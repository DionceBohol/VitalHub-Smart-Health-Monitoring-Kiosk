#include <Arduino.h>
#include <math.h>
#include <string.h>
// Serial-only control state. The Raspberry Pi owns networking.
namespace bpSafety {
enum Phase { IDLE, ZEROING, INFLATING, MEASURING, RELEASING, RELEASED, RELEASE_FAILED };
Phase phase=IDLE;
bool busy=false, stop=false, valid=false, nearZero=false;
float pressure=NAN;
uint32_t pressureAt=0;
const char *reason="none";
bool reserve() {
    // A retry may recheck release; runBPMeasurement still gates autozero and
    // inflation on a fresh successful releaseAndVerify().
    if (busy || stop) return false;
    busy=true; valid=false; nearZero=false; reason="none";
    return true;
}
void requestStop(const char *why="cancelled") { reason=why; stop=true; }
void observe(float p,uint32_t now) {
    pressure=p; pressureAt=now;
    if (!isfinite(p) || fabs(p)>2.0f) nearZero=false;
}
}

// Detects pneumatic faults, NOT whether a person is present.
struct CuffPressureGuard {
    bool established=false, previousValid=false;
    float previous=0;
    uint32_t previousAt=0;
    void reset() { established=false; previousValid=false; }
    bool lost(float p,uint32_t now) {
        bool sudden=previousValid && (uint32_t)(now-previousAt)<=250 && previous-p>=20;
        previous=p; previousAt=now; previousValid=isfinite(p);
        if (p>=30) established=true;
        return established && (p<10 || sudden);
    }
    bool noBuild(float p,uint32_t elapsed) const { return elapsed>=8000 && p<10; }
};

struct ReleaseConfirmation {
    bool tracking=false;
    uint32_t since=0;
    bool update(float p,uint32_t now) {
        if (!isfinite(p) || fabs(p)>2.0f) { tracking=false; return false; }
        if (!tracking) { tracking=true; since=now; }
        return (uint32_t)(now-since)>=500;
    }
};

ReleaseConfirmation idleReleaseConfirmation;
uint32_t idleReleaseCheckedAt=0;



bool cuffGuardActive = false;
bool bpCycleActive = false;
CuffPressureGuard cuffGuard;
bool releaseAndVerify();

// ============================================================
// VITAL-HUB DIY BLOOD PRESSURE MONITOR
// V8 - SAMPLING AND RESULT QUALITY UPDATE (UNVALIDATED PROTOTYPE)
//
// ESP32-WROOM-32
// XGZP6847A 0-40 kPa pressure sensor
//
// CURRENT PROTOTYPE SETTINGS (REQUIRE BENCH/REFERENCE VERIFICATION):
//
// Pressure sensitivity : 0.009800 V/mmHg
// Default zero         : 0.3987 V
// Inflation target     : 170 mmHg
// Release endpoint     : 55 mmHg (bounded by the existing deflation timeout)
// SYS ratio            : 0.55
// DIA ratio            : 0.70
//
// This is a research/thesis prototype.
// It is NOT a clinically validated medical device.
// ============================================================


// ============================================================
// PIN CONFIGURATION
// ============================================================

const int PUMP_PIN     = 25;
const int VALVE_PIN    = 27;
const int PRESSURE_PIN = 34;

// Normally-open valve:
//
// LOW  = valve OPEN   -> cuff releases
// HIGH = valve CLOSED -> cuff holds pressure


// ============================================================
// PRESSURE SENSOR CALIBRATION
// ============================================================

const float DEFAULT_ZERO_VOLTAGE = 0.3987f;

const float VOLTS_PER_MMHG = 0.009800f;

float zeroVoltage = DEFAULT_ZERO_VOLTAGE;


// ============================================================
// ADC SETTINGS
// ============================================================

const int ZERO_SAMPLES = 64;
const int READ_SAMPLES = 16;
const int WAVE_SAMPLES = 4; // legacy bench_noise / bench_steps baseline
const int BP_WAVE_SAMPLES = 64;
uint32_t bpMaxReadUs = 0;


// ============================================================
// PRESSURE SETTINGS
// ============================================================

const float INFLATION_TARGET_MMHG = 170.0f;

const float HARD_PRESSURE_LIMIT_MMHG = 190.0f;

// Current final controlled-deflation endpoint.
//
// Once pressure reaches ~55 mmHg,
// the valve opens fully.
const float CALIBRATION_END_MMHG = 55.0f;
const float BENCH_END_MMHG = 65.0f;


// ============================================================
// DIA EARLY RELEASE
// ============================================================

// KEEP FALSE.
//
// Keep the fixed release endpoint. The online DIA estimate
// is diagnostic only and must not release the cuff.
const bool ENABLE_DIA_EARLY_RELEASE = false;

const int DIA_CONFIRM_BEATS = 3;


// ============================================================
// FINAL OSCILLOMETRIC RATIOS
// ============================================================

const float SYS_RATIO = 0.55f;

const float FINAL_DIA_RATIO = 0.70f;

// Online detector is diagnostic only.
const float ONLINE_DIA_RATIO = 0.82f;


// ============================================================
// DIA DIAGNOSTIC RATIOS
// ============================================================
//
// Kept so future comparison testing can still inspect
// alternate DIA estimates without reflashing firmware.
// ============================================================

const int DIA_CANDIDATE_COUNT = 7;

const float DIA_CANDIDATE_RATIOS[DIA_CANDIDATE_COUNT] = {
    0.65f,
    0.68f,
    0.70f,
    0.72f,
    0.74f,
    0.76f,
    0.78f
};

float diaCandidateValues[DIA_CANDIDATE_COUNT];


// ============================================================
// V7 OVERLAPPING ENVELOPE SETTINGS
// ============================================================

const float ENV_MAX_CENTER_MMHG = 157.5f;
const float ENV_MIN_CENTER_MMHG = 57.5f;

// Envelope evaluated every 2.5 mmHg.
const float ENV_STEP_MMHG = 2.5f;

// +/-4 mmHg around every center point.
const float ENV_HALF_WINDOW_MMHG = 4.0f;

const int MAX_ENV_POINTS = 48;

const int MIN_PEAKS_PER_WINDOW = 2;

const int MIN_POINTS_EACH_SIDE = 4;

// DIA crossing must remain below threshold for
// additional points before being accepted.
const int DIA_CONFIRM_POINTS = 2;

// Never interpolate or confirm a crossing across missing pressure windows.
const float MAX_ENV_GAP_MMHG = ENV_STEP_MMHG + 0.1f;


// ============================================================
// PEAK STORAGE / ARTIFACT SETTINGS
// ============================================================

const int MAX_PEAKS = 120;

const float MAX_PEAK_PRESSURE_REVERSAL = 2.0f;

float peakPressure[MAX_PEAKS];
float peakAmplitude[MAX_PEAKS];

unsigned long peakTime[MAX_PEAKS];

int peakCount = 0;

int rejectedReversalPeaks = 0;


// ============================================================
// QUALITY SETTINGS
// ============================================================

const float MIN_SYS_MAP_GAP_MMHG = 8.0f;

const float MIN_MAP_DIA_GAP_MMHG = 8.0f;

const float MIN_PULSE_PRESSURE_MMHG = 18.0f;

// Diagnostic warning only.
const float MAX_ONLINE_FINAL_DIA_DIFFERENCE = 8.0f;

bool diaConsistencyWarning = false;

const char *measurementFailureReason = nullptr;


// ============================================================
// INFLATION SETTINGS
// ============================================================

const unsigned long MAX_INFLATION_TIME_MS = 25000;

const unsigned long STALL_CHECK_INTERVAL_MS = 4000;

const float MIN_STALL_PRESSURE_GAIN = 5.0f;

// OFF-ARM diagnostic only. This mode never calculates or publishes BP.
const float BENCH_INFLATION_TARGET_MMHG = 120.0f;
const float BENCH_PRESSURE_LIMIT_MMHG = 130.0f;
const unsigned long BENCH_CAPTURE_TIME_MS = 18000;
const unsigned long BENCH_VENT_INTERVAL_MS = 2000;
const unsigned long BENCH_VENT_PULSE_MS = 10;
int benchPulseCount = 0;
const char *benchEndReason = "duration_complete";


// ============================================================
// DEFLATION CONTROL
// ============================================================

const unsigned long VENT_INTERVAL_MS = 500;

const float TARGET_DEFLATION_RATE = 3.0f;

const float MIN_DEFLATION_RATE = 2.5f;

const float MAX_DEFLATION_RATE = 3.5f;

const unsigned long RATE_CONTROL_INTERVAL_MS = 1000;

const unsigned long MAX_DEFLATION_TIME_MS = 55000;

const float RATE_BASELINE_ALPHA = 0.008f;

const int BP_INITIAL_VENT_MS = 6;
const int BP_MIN_VENT_MS = 1;
const int BP_MAX_VENT_MS = 20;
// Extra authority only in the low-pressure tail, and only when rate feedback
// requests it. This is an experimental bound, not a calibrated valve model.
const int BP_TAIL_MAX_VENT_MS = 30;
const float BP_TAIL_PRESSURE_MMHG = 90.0f;
const float BP_VENT_TRACKING_MARGIN_MMHG = 0.5f;
const float BP_PERSISTENT_SLOW_RATE = 2.0f;
const float BP_PERSISTENT_SLOW_LAG_MMHG = 5.0f;

struct DeflationController {
    uint32_t startedMs, rateCheckedMs;
    float initialPressure, previousPressure, measuredRate;
    int pulseMs;
    unsigned int persistentSlowChecks;
    unsigned long pulses, heldOpportunities, pulsesAtRateCheck;

    void begin(float pressure, uint32_t now) {
        startedMs = rateCheckedMs = now;
        initialPressure = previousPressure = pressure;
        measuredRate = 0;
        pulseMs = BP_INITIAL_VENT_MS;
        persistentSlowChecks = 0;
        pulses = heldOpportunities = pulsesAtRateCheck = 0;
    }
    float target(uint32_t now) const {
        return initialPressure - TARGET_DEFLATION_RATE *
            ((uint32_t)(now - startedMs) / 1000.0f);
    }
    bool update(float pressure, uint32_t now) {
        uint32_t elapsed = now - rateCheckedMs;
        if (elapsed < RATE_CONTROL_INTERVAL_MS) return false;
        measuredRate = (previousPressure - pressure) * 1000.0f / elapsed;
        // A single quiet interval can be part of an uneven valve response.
        // Accelerate adaptation only after two consecutive slow rate checks,
        // each with actual vent attempts and a substantial trajectory lag.
        const bool persistentlySlow = measuredRate >= 0 &&
            measuredRate < BP_PERSISTENT_SLOW_RATE &&
            pressure > target(now) + BP_PERSISTENT_SLOW_LAG_MMHG &&
            pulses > pulsesAtRateCheck;
        persistentSlowChecks = persistentlySlow ? min(persistentSlowChecks + 1, 2u) : 0;
        if (measuredRate > MAX_DEFLATION_RATE) {
            pulseMs -= 2;
        } else if (measuredRate < MIN_DEFLATION_RATE &&
                   pressure > target(now) + 2.0f && pulses > pulsesAtRateCheck) {
            // Increase slowly only after actual vent attempts were insufficient.
            // Holding the valve closed must not wind up the next pulse width.
            pulseMs += persistentSlowChecks >= 2 ? 2 : 1;
        }
        const int maxPulse = pressure < BP_TAIL_PRESSURE_MMHG ?
            BP_TAIL_MAX_VENT_MS : BP_MAX_VENT_MS;
        pulseMs = constrain(pulseMs, BP_MIN_VENT_MS, maxPulse);
        previousPressure = pressure;
        rateCheckedMs = now;
        pulsesAtRateCheck = pulses;
        return true;
    }
    bool mayVent(float pressure, uint32_t now) const {
        return isfinite(pressure) && measuredRate <= MAX_DEFLATION_RATE &&
            pressure > target(now) + BP_VENT_TRACKING_MARGIN_MMHG;
    }
};
DeflationController bpDeflation;


// ============================================================
// OSCILLOMETRIC SAMPLING
// ============================================================

const unsigned long SAMPLE_INTERVAL_US = 10000;

// Approximately 100 samples/second.

const float HP_ALPHA = 0.9695f;

const float LP_ALPHA = 0.2391f;

const float CUFF_BASELINE_ALPHA = 0.03f;

const float MIN_PEAK_AMPLITUDE_MMHG = 0.12f;

const unsigned long MIN_BEAT_INTERVAL_MS = 300;

const unsigned long MAX_BEAT_INTERVAL_MS = 1500;

const unsigned long VALVE_ARTIFACT_IGNORE_MS = 150;


// ============================================================
// FILTER STATE
// ============================================================

bool filterInitialized = false;

float previousInput = 0.0f;

float hpState = 0.0f;

float lpState = 0.0f;

float cuffBaseline = 0.0f;

float rateBaseline = 0.0f;

float bandPrev2 = 0.0f;

float bandPrev1 = 0.0f;

float cuffPrev1 = 0.0f;

unsigned long timePrev1 = 0;

unsigned long lastDetectedBeat = 0;

unsigned long artifactIgnoreUntil = 0;

bool valvePulseActive = false;
unsigned long valvePulseStartedMs = 0;
unsigned long valvePulseDurationMs = 0;
bool artifactWindowActive = false;
bool previousPeakSampleAllowed = false;
bool olderPeakSampleAllowed = false;
unsigned long missedSampleSlots = 0;

// Optional RAM capture: no serial output in the sampling path. Dump only
// after the cuff is released. Covers settling + the 55-second timeout.
struct WaveTraceSample {
    uint32_t elapsedUs;
    float pressure;
    uint8_t flags; // bit 0: valve open; bit 1: peak recording allowed
};
const int MAX_TRACE_SAMPLES = 5800;
int waveTraceCount = 0;
bool waveTraceEnabled = false;
bool waveTraceOverflow = false;
unsigned long waveTraceStartUs = 0;

// Separate voltage trace: no pressure conversion, zero clipping or BP filtering.
// Used only with the cuff vented and the external actuator supply disconnected.
struct NoiseTraceSample {
    uint32_t elapsedUs;
    float voltage;
    float mean64;
    uint16_t minMv;
    uint16_t maxMv;
    uint32_t burstUs;
};
const unsigned long NOISE_SETTLE_TIME_MS = 2500;
const uint32_t NOISE_CAPTURE_TIME_US = 10000000;
const int MAX_NOISE_SAMPLES = NOISE_CAPTURE_TIME_US / SAMPLE_INTERVAL_US;
// These captures are mutually exclusive and dumped before a command returns.
// Reuse storage to reduce ESP32 static DRAM use. No heap
// allocation or buffer resizing occurs while the pump/valve is active.
static union {
    WaveTraceSample waveTrace[MAX_TRACE_SAMPLES];
    NoiseTraceSample noiseTrace[MAX_NOISE_SAMPLES];
};
int noiseTraceCount = 0;
bool noiseTraceOverflow = false;

enum DiagnosticKind : uint8_t { DIAG_MAP, DIAG_DIA, DIAG_RATE, DIAG_REVERSAL };
struct AcquisitionDiagnostic {
    uint32_t timeMs;
    float value;
    int detail;
    DiagnosticKind kind;
};
const int MAX_ACQUISITION_DIAGNOSTICS = 128;
AcquisitionDiagnostic acquisitionDiagnostics[MAX_ACQUISITION_DIAGNOSTICS];
int acquisitionDiagnosticCount = 0;
unsigned long droppedDiagnostics = 0;
unsigned long droppedLiveFrames = 0;

void recordDiagnostic(DiagnosticKind kind, float value, int detail = 0) {
    if (acquisitionDiagnosticCount >= MAX_ACQUISITION_DIAGNOSTICS) {
        ++droppedDiagnostics;
        return;
    }
    acquisitionDiagnostics[acquisitionDiagnosticCount++] = {
        (uint32_t)millis(), value, detail, kind
    };
}

void dumpAcquisitionDiagnostics() {
    Serial.println("DEFERRED DIAGNOSTICS (pump off, valve commanded open)");
    for (int i = 0; i < acquisitionDiagnosticCount; ++i) {
        const AcquisitionDiagnostic &event = acquisitionDiagnostics[i];
        Serial.print("T=");
        Serial.print(event.timeMs);
        Serial.print(" ms ");
        switch (event.kind) {
            case DIAG_MAP: Serial.print("ONLINE MAP candidate = "); break;
            case DIAG_DIA: Serial.print("ONLINE DIA CANDIDATE = "); break;
            case DIAG_RATE: Serial.print("SMOOTH deflation rate = "); break;
            case DIAG_REVERSAL: Serial.print("REJECT pressure reversal P= "); break;
        }
        Serial.print(event.value, 2);
        if (event.kind == DIAG_RATE) {
            Serial.print(" mmHg/s | next valve pulse=");
            Serial.print(event.detail);
            Serial.println(" ms");
        } else {
            Serial.println(" mmHg");
        }
    }
    Serial.print("Dropped diagnostic events: ");
    Serial.println(droppedDiagnostics);
    Serial.print("Skipped live status frames: ");
    Serial.println(droppedLiveFrames);
}

void sendDeflationLiveJSON(float pressure, const char *stage = "deflating") {
    char frame[160];
    int length = snprintf(frame, sizeof(frame),
        "{\"status\":\"measuring\",\"stage\":\"%s\",\"pressure_mmhg\":%.1f,\"prototype\":true}\n",
        stage, pressure);
    // There is one application writer. Never wait for UART capacity while
    // measuring: dropping a UI update is preferable to losing ADC samples.
    if (length <= 0 || length >= (int)sizeof(frame) ||
        Serial.availableForWrite() < length) {
        ++droppedLiveFrames;
        return;
    }
    Serial.write((const uint8_t *)frame, (size_t)length);
}

bool qualityFailure(const char *reason) {
    measurementFailureReason = reason;
    return false;
}

bool envelopePointsAdjacent(float higher, float lower) {
    float gap = higher - lower;
    return isfinite(gap) && gap > 0.0f && gap <= MAX_ENV_GAP_MMHG;
}

bool peakRecordingAllowed(unsigned long now) {
    if (valvePulseActive) return false;
    if (artifactWindowActive) {
        if ((int32_t)(now - artifactIgnoreUntil) < 0) return false;
        artifactWindowActive = false;
    }
    return true;
}

void captureWaveTrace(float pressure, unsigned long sampleUs, bool allowed) {
    if (!waveTraceEnabled) return;
    if (waveTraceCount >= MAX_TRACE_SAMPLES) {
        waveTraceOverflow = true;
        return;
    }
    waveTrace[waveTraceCount++] = {
        (uint32_t)(sampleUs - waveTraceStartUs), pressure,
        (uint8_t)((valvePulseActive ? 1 : 0) | (allowed ? 2 : 0))
    };
}

void dumpWaveTrace() {
    if (!waveTraceEnabled) return;
    Serial.println("TRACE_BEGIN elapsed_us,pressure_mmhg,flags");
    for (int i = 0; i < waveTraceCount; ++i) {
        Serial.print(waveTrace[i].elapsedUs);
        Serial.print(',');
        Serial.print(waveTrace[i].pressure, 4);
        Serial.print(',');
        Serial.println(waveTrace[i].flags);
    }
    Serial.print("TRACE_END overflow=");
    Serial.println(waveTraceOverflow ? "true" : "false");
}

// A delayed loop must skip missed slots, not feed several back-to-back
// ADC reads into filters whose coefficients assume a 10-ms sample interval.
bool waveformSampleDue(unsigned long sampleUs, unsigned long &nextSampleUs) {
    int32_t lateness = (int32_t)(sampleUs - nextSampleUs);
    if (lateness < 0) return false;
    unsigned long skipped = (unsigned long)lateness / SAMPLE_INTERVAL_US;
    missedSampleSlots += skipped;
    if (skipped > 0) {
        // The local-maximum stencil must contain three consecutive samples.
        previousPeakSampleAllowed = false;
        olderPeakSampleAllowed = false;
    }
    nextSampleUs += (skipped + 1) * SAMPLE_INTERVAL_US;
    return true;
}


// ============================================================
// ONLINE MAP / DIA TRACKING
// ============================================================

float onlineMaxAmplitude = 0.0f;

float onlineMapPressure = NAN;

int onlineMaxPeakIndex = -1;

bool onlineMapLocked = false;

int diaBelowCount = 0;

bool diaConfirmed = false;

float onlineDiaPressure = NAN;


// ============================================================
// BASIC HARDWARE CONTROL
// ============================================================

void pumpOn() {
    digitalWrite(PUMP_PIN, HIGH);
}


void pumpOff() {
    digitalWrite(PUMP_PIN, LOW);
}


void valveOpen() {
    digitalWrite(VALVE_PIN, LOW);
}


void valveClose() {
    digitalWrite(VALVE_PIN, HIGH);
}


void safeState() {

    pumpOff();

    valveOpen();
    valvePulseActive = false;
}


// ============================================================
// EMERGENCY STOP
// ============================================================

bool emergencyStopRequested() {

    if (bpSafety::stop) return true;

    while (Serial.available()) {

        char c = Serial.read();

        if (
            c == 'x' ||
            c == 'X'
        ) {
            if (bpCycleActive) bpSafety::requestStop("emergency_stop");
            return true;
        }
    }

    return false;
}


// ============================================================
// SENSOR READING
// ============================================================

float readVoltageSamples(int samples) {

    uint32_t totalMv = 0;

    for (
        int i = 0;
        i < samples;
        i++
    ) {

        totalMv +=
            analogReadMilliVolts(
                PRESSURE_PIN
            );
    }


    return
        (
            (float)totalMv /
            (float)samples
        )
        /
        1000.0f;
}


float readStableVoltage() {

    return
        readVoltageSamples(
            READ_SAMPLES
        );
}


float readWaveVoltage() {

    return
        readVoltageSamples(
            WAVE_SAMPLES
        );
}


// ============================================================
// VOLTAGE -> mmHg
// ============================================================

float voltageToMmHg(float voltage) {

    float pressure =
        (
            voltage -
            zeroVoltage
        )
        /
        VOLTS_PER_MMHG;


    if (pressure < 0.0f) {

        pressure = 0.0f;
    }


    return pressure;
}


float readPressure() {
    float p=voltageToMmHg(readStableVoltage());
    bpSafety::observe(p,(uint32_t)millis());
    return p;
}


float readWavePressure() {

    return
        voltageToMmHg(
            readWaveVoltage()
        );
}


// ============================================================
// AUTOZERO
// ============================================================

bool performAutoZero() {

    safeState();


    Serial.println();

    Serial.println(
        "Releasing cuff..."
    );

    Serial.println(
        "Measuring atmospheric zero..."
    );


    unsigned long releaseStarted=millis();
    while (millis()-releaseStarted<2500) {
        if (emergencyStopRequested()) { safeState(); return false; }
        delay(5);
    }


    uint32_t totalMv = 0;


    for (
        int i = 0;
        i < ZERO_SAMPLES;
        i++
    ) {

        if (emergencyStopRequested()) { safeState(); return false; }

        totalMv +=
            analogReadMilliVolts(
                PRESSURE_PIN
            );


        delay(5);
    }


    zeroVoltage =
        (
            (float)totalMv /
            ZERO_SAMPLES
        )
        /
        1000.0f;


    Serial.print(
        "Zero voltage = "
    );

    Serial.print(
        zeroVoltage,
        4
    );

    Serial.println(
        " V"
    );


    if (
        zeroVoltage < 0.25f ||
        zeroVoltage > 0.55f
    ) {

        Serial.println(
            "ERROR: Abnormal pressure sensor zero."
        );


        safeState();

        return false;
    }


    return true;
}


// ============================================================
// JSON LIVE STATUS
// ============================================================

void sendLiveJSON(
    const char *stage,
    float pressure
) {

    Serial.print(
        "{\"status\":\"measuring\",\"stage\":\""
    );

    Serial.print(stage);

    Serial.print(
        "\",\"pressure_mmhg\":"
    );

    Serial.print(
        pressure,
        1
    );

    Serial.println(
        ",\"prototype\":true}"
    );
}


// ============================================================
// JSON ERROR
// ============================================================

void sendAbortJSON(
    const char *reason
) {

    if (bpSafety::busy) {
        bpSafety::valid=false;
        if (!bpSafety::stop) bpSafety::reason=reason;
    }

    Serial.print(
        "{\"status\":\"error\",\"reason\":\""
    );

    Serial.print(reason);

    Serial.println(
        "\",\"prototype\":true}"
    );
}


// ============================================================
// INFLATION
// ============================================================

// Apply the limit to EVERY inflation reading, including live/stall reads.
// Release before serial reporting so a slow monitor cannot delay the response.
bool inflationReadingSafe(float pressure, float limit) {
    if (!isfinite(pressure) || pressure >= limit) {
        safeState();
        sendAbortJSON(isfinite(pressure) ? "pressure_limit" : "invalid_pressure");
        return false;
    }
    if (cuffGuardActive && cuffGuard.lost(pressure,(uint32_t)millis())) {
        safeState(); sendAbortJSON("cuff_pressure_lost"); return false;
    }
    return true;
}

bool finishInflation(float pressure) {
    pumpOff();
    Serial.println();
    Serial.print("Inflation complete: ");
    Serial.print(pressure, 1);
    Serial.println(" mmHg");
    return true;
}

bool inflateCuff(float targetMmHg = INFLATION_TARGET_MMHG,
                 float pressureLimitMmHg = HARD_PRESSURE_LIMIT_MMHG) {

    if (!isfinite(targetMmHg) || targetMmHg <= 0 ||
        targetMmHg > INFLATION_TARGET_MMHG || !isfinite(pressureLimitMmHg) ||
        pressureLimitMmHg <= targetMmHg || pressureLimitMmHg > HARD_PRESSURE_LIMIT_MMHG) {
        safeState();
        sendAbortJSON("invalid_inflation_target");
        return false;
    }

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " STAGE 1: INFLATION"
    );

    Serial.println(
        "========================================"
    );


    valveClose();

    pumpOff();


    delay(250);


    unsigned long start =
        millis();


    unsigned long lastJson =
        0;


    unsigned long lastStallCheck =
        millis();


    float stallReferencePressure =
        readPressure();
    if (!inflationReadingSafe(stallReferencePressure, pressureLimitMmHg)) return false;


    while (true) {

        if (
            emergencyStopRequested()
        ) {

            safeState();


            sendAbortJSON(
                "emergency_stop"
            );


            return false;
        }


        float pressure =
            readPressure();


        if (!inflationReadingSafe(pressure, pressureLimitMmHg)) return false;
        if (cuffGuardActive && cuffGuard.noBuild(pressure,(uint32_t)(millis()-start))) {
            safeState(); sendAbortJSON("pressure_not_building"); return false;
        }
        if (pressure >= targetMmHg) return finishInflation(pressure);


        // ----------------------------------------------------
        // PRESSURE-DEPENDENT PUMP PULSE
        // ----------------------------------------------------

        unsigned long pumpPulse;


        if (
            pressure < 120.0f
        ) {

            pumpPulse = 60;

        } else if (
            pressure < 150.0f
        ) {

            pumpPulse = 45;

        } else {

            pumpPulse = 30;
        }


        pumpOn();
        unsigned long pulseStart = millis();
        while (millis() - pulseStart < pumpPulse) {
            if (emergencyStopRequested()) {
                safeState();
                sendAbortJSON("emergency_stop");
                return false;
            }
            pressure = readPressure();
            if (!inflationReadingSafe(pressure, pressureLimitMmHg)) return false;
            if (pressure >= targetMmHg) return finishInflation(pressure);
            delay(2);
        }
        pumpOff();
        // Keep observing during pneumatic settling; don't discard a transient
        // over-limit reading just because pressure is lower on the next loop.
        unsigned long settleStart = millis();
        while (millis() - settleStart < 65) {
            if (emergencyStopRequested()) {
                safeState();
                sendAbortJSON("emergency_stop");
                return false;
            }
            pressure = readPressure();
            if (!inflationReadingSafe(pressure, pressureLimitMmHg)) return false;
            if (pressure >= targetMmHg) return finishInflation(pressure);
            delay(2);
        }


        // ----------------------------------------------------
        // LIVE PRESSURE JSON
        // ----------------------------------------------------

        if (
            millis() -
            lastJson >=
            300
        ) {

            pressure =
                readPressure();
            if (!inflationReadingSafe(pressure, pressureLimitMmHg)) return false;
            if (pressure >= targetMmHg) return finishInflation(pressure);

            sendLiveJSON(
                "inflating",
                pressure
            );


            lastJson =
                millis();
        }


        // ----------------------------------------------------
        // PUMP STALL CHECK
        // ----------------------------------------------------

        if (
            millis() -
            lastStallCheck >=
            STALL_CHECK_INTERVAL_MS
        ) {

            float currentPressure =
                readPressure();
            if (!inflationReadingSafe(currentPressure, pressureLimitMmHg)) return false;
            if (currentPressure >= targetMmHg) return finishInflation(currentPressure);


            float gain =
                currentPressure -
                stallReferencePressure;


            Serial.print(
                "Inflation gain: "
            );

            Serial.print(
                gain,
                1
            );

            Serial.println(
                " mmHg / 4 sec"
            );


            if (
                currentPressure >
                30.0f
                &&
                gain <
                MIN_STALL_PRESSURE_GAIN
            ) {

                Serial.println(
                    "Inflation stall detected."
                );


                safeState();


                sendAbortJSON(
                    "inflation_stall"
                );


                return false;
            }


            stallReferencePressure =
                currentPressure;


            lastStallCheck =
                millis();
        }


        // ----------------------------------------------------
        // INFLATION TIMEOUT
        // ----------------------------------------------------

        if (
            millis() -
            start >
            MAX_INFLATION_TIME_MS
        ) {

            Serial.println(
                "Inflation timeout."
            );


            safeState();


            sendAbortJSON(
                "inflation_timeout"
            );


            return false;
        }
    }
}


// ============================================================
// RESET WAVEFORM FILTER
// ============================================================

void resetWaveformFilter(float pressure) {

    valvePulseActive = false;
    artifactWindowActive = false;
    previousPeakSampleAllowed = false;
    olderPeakSampleAllowed = false;
    missedSampleSlots = 0;
    waveTraceCount = 0;
    waveTraceOverflow = false;
    waveTraceStartUs = micros();
    measurementFailureReason = nullptr;

    acquisitionDiagnosticCount = 0;
    droppedDiagnostics = 0;
    droppedLiveFrames = 0;

    filterInitialized =
        true;


    previousInput =
        pressure;


    hpState =
        0.0f;


    lpState =
        0.0f;


    cuffBaseline =
        pressure;


    rateBaseline =
        pressure;


    bandPrev2 =
        0.0f;


    bandPrev1 =
        0.0f;


    cuffPrev1 =
        pressure;


    timePrev1 =
        millis();


    lastDetectedBeat =
        0;


    artifactIgnoreUntil =
        0;


    peakCount =
        0;


    rejectedReversalPeaks =
        0;


    onlineMaxAmplitude =
        0.0f;


    onlineMapPressure =
        NAN;


    onlineMaxPeakIndex =
        -1;


    onlineMapLocked =
        false;


    diaBelowCount =
        0;


    diaConfirmed =
        false;


    onlineDiaPressure =
        NAN;


    diaConsistencyWarning =
        false;


    for (
        int i = 0;
        i < DIA_CANDIDATE_COUNT;
        i++
    ) {

        diaCandidateValues[i] =
            NAN;
    }
}


// ============================================================
// ONLINE MAP / DIA TRACKER
// ============================================================

void updateOnlineEnvelope() {

    if (
        peakCount < 3
    ) {

        return;
    }


    int i =
        peakCount -
        1;


    float envelope =
        (
            peakAmplitude[i]
            +
            peakAmplitude[
                i - 1
            ]
            +
            peakAmplitude[
                i - 2
            ]
        )
        /
        3.0f;


    float pressure =
        peakPressure[i];


    // --------------------------------------------------------
    // NEW MAXIMUM
    // --------------------------------------------------------

    if (
        envelope >
        onlineMaxAmplitude
    ) {

        onlineMaxAmplitude =
            envelope;


        onlineMapPressure =
            pressure;


        onlineMaxPeakIndex =
            i;


        onlineMapLocked =
            false;


        diaBelowCount =
            0;


        diaConfirmed =
            false;


        onlineDiaPressure =
            NAN;


        return;
    }


    // --------------------------------------------------------
    // ONLINE MAP CONFIRMATION
    // --------------------------------------------------------

    if (
        !onlineMapLocked
        &&
        onlineMaxPeakIndex >= 0
        &&
        (
            i -
            onlineMaxPeakIndex
        ) >= 4
        &&
        pressure <
        onlineMapPressure -
        6.0f
        &&
        onlineMaxAmplitude >=
        0.50f
    ) {

        onlineMapLocked =
            true;


        recordDiagnostic(DIAG_MAP, onlineMapPressure);

    }


    if (
        !onlineMapLocked
    ) {

        return;
    }


    // --------------------------------------------------------
    // ONLINE DIA
    // --------------------------------------------------------

    float diaThreshold =
        onlineMaxAmplitude *
        ONLINE_DIA_RATIO;


    if (
        envelope <=
        diaThreshold
        &&
        pressure <
        onlineMapPressure -
        4.0f
    ) {

        diaBelowCount++;

    } else {

        diaBelowCount =
            0;
    }


    if (
        !diaConfirmed
        &&
        diaBelowCount >=
        DIA_CONFIRM_BEATS
    ) {

        diaConfirmed =
            true;


        onlineDiaPressure =
            pressure;


        recordDiagnostic(DIAG_DIA, onlineDiaPressure);

    }
}


// ============================================================
// STORE OSCILLATION PEAK
// ============================================================

void storePeak(
    float pressure,
    float amplitude,
    unsigned long beatTime
) {

    if (
        peakCount >=
        MAX_PEAKS
    ) {

        return;
    }


    // --------------------------------------------------------
    // REJECT LARGE UPWARD PRESSURE REVERSAL
    // --------------------------------------------------------

    if (
        peakCount > 0
        &&
        pressure >
        peakPressure[
            peakCount - 1
        ]
        +
        MAX_PEAK_PRESSURE_REVERSAL
    ) {

        rejectedReversalPeaks++;


        recordDiagnostic(DIAG_REVERSAL, pressure);

        return;
    }


    peakPressure[
        peakCount
    ] =
        pressure;


    peakAmplitude[
        peakCount
    ] =
        amplitude;


    peakTime[
        peakCount
    ] =
        beatTime;


    peakCount++;


    updateOnlineEnvelope();
}


// ============================================================
// PROCESS OSCILLOMETRIC SAMPLE
// ============================================================

void processWaveformSample(
    float pressure,
    unsigned long now,
    bool allowPeakRecording
) {

    if (
        !filterInitialized
    ) {

        resetWaveformFilter(
            pressure
        );


        return;
    }


    // --------------------------------------------------------
    // CUFF PRESSURE BASELINE
    // --------------------------------------------------------

    cuffBaseline +=
        CUFF_BASELINE_ALPHA *
        (
            pressure -
            cuffBaseline
        );


    // --------------------------------------------------------
    // RATE CONTROL BASELINE
    // --------------------------------------------------------

    rateBaseline +=
        RATE_BASELINE_ALPHA *
        (
            pressure -
            rateBaseline
        );


    // --------------------------------------------------------
    // HIGH-PASS FILTER
    // --------------------------------------------------------

    float hp =
        HP_ALPHA *
        (
            hpState
            +
            pressure
            -
            previousInput
        );


    previousInput =
        pressure;


    hpState =
        hp;


    // --------------------------------------------------------
    // LOW-PASS FILTER
    // --------------------------------------------------------

    lpState +=
        LP_ALPHA *
        (
            hp -
            lpState
        );


    float band =
        lpState;


    // --------------------------------------------------------
    // PEAK DETECTION
    // --------------------------------------------------------

    bool localMaximum =
        (
            bandPrev1 >
            bandPrev2
        )
        &&
        (
            bandPrev1 >=
            band
        );


    bool amplitudeOkay =
        bandPrev1 >=
        MIN_PEAK_AMPLITUDE_MMHG;


    bool refractoryOkay =
        (
            lastDetectedBeat ==
            0
        )
        ||
        (
            timePrev1 -
            lastDetectedBeat >=
            MIN_BEAT_INTERVAL_MS
        );


    // The peak is the previous sample; require its neighbours to be clean
    // too. Otherwise a valve edge can be mistaken for a local maximum.
    bool outsideValveArtifact =
        previousPeakSampleAllowed && olderPeakSampleAllowed;


    if (
        allowPeakRecording
        &&
        localMaximum
        &&
        amplitudeOkay
        &&
        refractoryOkay
        &&
        outsideValveArtifact
    ) {

        storePeak(
            cuffPrev1,
            bandPrev1,
            timePrev1
        );


        lastDetectedBeat =
            timePrev1;
    }


    bandPrev2 =
        bandPrev1;


    bandPrev1 =
        band;


    cuffPrev1 =
        cuffBaseline;


    timePrev1 =
        now;

    olderPeakSampleAllowed = previousPeakSampleAllowed;
    previousPeakSampleAllowed = allowPeakRecording;
}


// ============================================================
// BASE VALVE PULSE
// ============================================================

// ============================================================
// CONTROLLED DEFLATION
// ============================================================

// Measurement-only acquisition: keep valve deadlines and x responsive
// during the 64-conversion burst, and mask any burst that overlaps an artifact.
void serviceMeasurementValve(unsigned long &lastVent) {
    unsigned long now = millis();
    if (valvePulseActive && now - valvePulseStartedMs >= valvePulseDurationMs) {
        valveClose();
        valvePulseActive = false;
        artifactIgnoreUntil = now + VALVE_ARTIFACT_IGNORE_MS;
        artifactWindowActive = true;
        lastVent = now;
    }
}

bool readMeasurementPressure(float &pressure, bool &allowed, unsigned long &lastVent) {
    uint32_t started = (uint32_t)micros();
    uint32_t totalMv = 0;
    allowed = peakRecordingAllowed(millis());
    for (int j = 0; j < BP_WAVE_SAMPLES; ++j) {
        if (emergencyStopRequested()) {
            safeState();
            sendAbortJSON("emergency_stop");
            return false;
        }
        serviceMeasurementValve(lastVent);
        allowed = allowed && peakRecordingAllowed(millis());
        totalMv += analogReadMilliVolts(PRESSURE_PIN);
    }
    serviceMeasurementValve(lastVent);
    allowed = allowed && peakRecordingAllowed(millis());
    uint32_t elapsed = (uint32_t)micros() - started;
    if (elapsed > bpMaxReadUs) bpMaxReadUs = elapsed;
    pressure = voltageToMmHg(totalMv / (1000.0f * BP_WAVE_SAMPLES));
    bpSafety::observe(pressure,(uint32_t)millis());
    if (!isfinite(pressure) || pressure >= HARD_PRESSURE_LIMIT_MMHG) {
        safeState();
        sendAbortJSON(isfinite(pressure) ? "pressure_limit" : "invalid_pressure");
        return false;
    }
    if (cuffGuardActive && cuffGuard.lost(pressure,(uint32_t)millis())) {
        safeState();sendAbortJSON("cuff_pressure_lost");return false;
    }
    return true;
}

// Replace the old blind pre-deflation pause with a monitored pause.
bool holdBeforeMeasurement() {
    unsigned long started = millis();
    while (millis() - started < 800) {
        if (emergencyStopRequested()) {
            safeState(); sendAbortJSON("emergency_stop"); return false;
        }
        if (!inflationReadingSafe(readPressure(), HARD_PRESSURE_LIMIT_MMHG)) return false;
        delay(2);
    }
    return true;
}

bool performDeflation() {

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " STAGE 2: CONTROLLED DEFLATION V8 QUALITY"
    );

    Serial.println(
        "========================================"
    );


    pumpOff();

    valveClose();


    bpMaxReadUs = 0;
    bpDeflation.begin(0, (uint32_t)millis());
    float startPressure =
        readPressure();
    if (!inflationReadingSafe(startPressure, HARD_PRESSURE_LIMIT_MMHG)) return false;


    resetWaveformFilter(
        startPressure
    );


    Serial.println(
        "Settling cuff pressure..."
    );


    unsigned long settleStart =
        millis();
    unsigned long settleLastVent = settleStart;


    unsigned long nextSampleUs =
        micros();


    // --------------------------------------------------------
    // INITIAL SETTLING
    // --------------------------------------------------------

    while (
        millis() -
        settleStart <
        1200
    ) {

        if (
            emergencyStopRequested()
        ) {

            safeState();


            sendAbortJSON(
                "emergency_stop"
            );


            return false;
        }


        unsigned long sampleUs = micros();
        if (waveformSampleDue(sampleUs, nextSampleUs)) {


            float pressure;
            bool allowed;
            if (!readMeasurementPressure(pressure, allowed, settleLastVent)) return false;

            captureWaveTrace(pressure, sampleUs, false);


            processWaveformSample(
                pressure,
                millis(),
                false
            );
        }
    }


    unsigned long start =
        millis();


    unsigned long lastVent =
        millis();


    unsigned long lastJson =
        0;


    // Use the faster cuff baseline for control; retain the existing filters
    // and waveform processing. The target starts after the settling period.
    bpDeflation.begin(cuffBaseline, (uint32_t)start);

    // --------------------------------------------------------
    // MAIN CONTROLLED-DEFLATION LOOP
    // --------------------------------------------------------

    while (true) {

        if (
            emergencyStopRequested()
        ) {

            safeState();


            sendAbortJSON(
                "emergency_stop"
            );


            return false;
        }


        unsigned long now =
            millis();

        serviceMeasurementValve(lastVent);

        // Closing may advance lastVent across a millisecond boundary. Refresh
        // now before unsigned interval subtraction to avoid an immediate reopen.
        now = millis();

        // ----------------------------------------------------
        // PRESSURE / WAVEFORM SAMPLING
        // ----------------------------------------------------

        unsigned long sampleUs = micros();
        if (waveformSampleDue(sampleUs, nextSampleUs)) {


            float pressure;
            bool allowed;
            if (!readMeasurementPressure(pressure, allowed, lastVent)) return false;
            now = millis();
            captureWaveTrace(pressure, sampleUs, allowed);


            processWaveformSample(
                pressure,
                now,
                allowed
            );


            // ------------------------------------------------
            // FUTURE ONLINE DIA RELEASE
            // ------------------------------------------------

            if (
                ENABLE_DIA_EARLY_RELEASE
                &&
                diaConfirmed
            ) {

                Serial.println();

                Serial.println(
                    "DIA confirmed."
                );

                Serial.println(
                    "Opening valve fully."
                );


                return true;
            }


            // ------------------------------------------------
            // FINAL CONTROLLED-DEFLATION RELEASE ENDPOINT
            // ------------------------------------------------

            if (
                cuffBaseline <=
                CALIBRATION_END_MMHG
            ) {

                Serial.println();

                Serial.print(
                    "Release endpoint reached at "
                );

                Serial.print(
                    cuffBaseline,
                    1
                );

                Serial.println(
                    " mmHg"
                );


                Serial.println(
                    "Opening valve fully."
                );


                return true;
            }


            if (
                pressure >=
                HARD_PRESSURE_LIMIT_MMHG
            ) {

                safeState();


                sendAbortJSON(
                    "pressure_limit"
                );


                return false;
            }
        }


        // ----------------------------------------------------
        // LIVE JSON
        // ----------------------------------------------------

        if (
            !valvePulseActive &&
            now -
            lastJson >=
            500
        ) {

            sendDeflationLiveJSON(cuffBaseline);


            lastJson =
                now;
        }


        // Update feedback before deciding whether another opening is allowed.
        if (!valvePulseActive && bpDeflation.update(cuffBaseline, (uint32_t)now)) {
            recordDiagnostic(DIAG_RATE, bpDeflation.measuredRate, bpDeflation.pulseMs);
        }

        if (!valvePulseActive && now - lastVent >= VENT_INTERVAL_MS) {
            if (bpDeflation.mayVent(cuffBaseline, (uint32_t)now)) {
                valveOpen();
                valvePulseActive = true;
                valvePulseStartedMs = millis();
                valvePulseDurationMs = (unsigned long)bpDeflation.pulseMs;
                ++bpDeflation.pulses;
                previousPeakSampleAllowed = false;
                olderPeakSampleAllowed = false;
            } else {
                // Recheck after one interval instead of counting every loop.
                // No pump action is used to compensate for a pressure drop.
                lastVent = now;
                ++bpDeflation.heldOpportunities;
            }
        }

        // ----------------------------------------------------
        // DEFLATION TIMEOUT
        // ----------------------------------------------------

        if (
            now -
            start >
            MAX_DEFLATION_TIME_MS
        ) {

            Serial.println(
                "ERROR: Deflation timeout."
            );


            safeState();


            sendAbortJSON(
                "deflation_timeout"
            );


            return false;
        }
    }
}


// ============================================================
// MEDIAN
// ============================================================

float medianFloat(
    float values[],
    int count
) {

    if (
        count <= 0
    ) {

        return NAN;
    }


    for (
        int i = 1;
        i < count;
        i++
    ) {

        float key =
            values[i];


        int j =
            i - 1;


        while (
            j >= 0
            &&
            values[j] >
            key
        ) {

            values[
                j + 1
            ] =
                values[j];


            j--;
        }


        values[
            j + 1
        ] =
            key;
    }


    if (
        count %
        2
    ) {

        return
            values[
                count / 2
            ];
    }


    return
        (
            values[
                count / 2 - 1
            ]
            +
            values[
                count / 2
            ]
        )
        /
        2.0f;
}


// ============================================================
// INTERPOLATE PRESSURE
// ============================================================

float interpolatePressure(
    float p1,
    float a1,
    float p2,
    float a2,
    float target
) {

    float delta =
        a2 -
        a1;


    if (
        fabs(delta) <
        0.000001f
    ) {

        return
            (
                p1 +
                p2
            )
            /
            2.0f;
    }


    float fraction =
        (
            target -
            a1
        )
        /
        delta;


    return
        p1
        +
        fraction *
        (
            p2 -
            p1
        );
}


// ============================================================
// BUILD V7 OVERLAPPING ENVELOPE
// ============================================================

int buildOverlappingEnvelope(
    float envPressure[],
    float rawEnvelope[],
    float smoothEnvelope[],
    int samplesPerPoint[]
) {

    int used =
        0;

    // Window overlap must not extend the envelope beyond measured peak
    // pressures. In particular, it must not invent diastolic confirmation
    // points below an incomplete capture's last recorded pulse.
    float lowestPeak = INFINITY, highestPeak = -INFINITY;
    for (int i = 0; i < peakCount; ++i) {
        if (peakPressure[i] < lowestPeak) lowestPeak = peakPressure[i];
        if (peakPressure[i] > highestPeak) highestPeak = peakPressure[i];
    }


    for (
        float center =
            ENV_MAX_CENTER_MMHG;

        center >=
            ENV_MIN_CENTER_MMHG;

        center -=
            ENV_STEP_MMHG
    ) {

        if (center < lowestPeak || center > highestPeak) continue;

        if (
            used >=
            MAX_ENV_POINTS
        ) {

            break;
        }


        float amplitudes[
            MAX_PEAKS
        ];


        int count =
            0;


        for (
            int i = 0;
            i < peakCount;
            i++
        ) {

            if (
                fabs(
                    peakPressure[i] -
                    center
                )
                <=
                ENV_HALF_WINDOW_MMHG
            ) {

                amplitudes[count] =
                    peakAmplitude[i];


                count++;


                if (
                    count >=
                    MAX_PEAKS
                ) {

                    break;
                }
            }
        }


        if (
            count <
            MIN_PEAKS_PER_WINDOW
        ) {

            continue;
        }


        float copy[
            MAX_PEAKS
        ];


        for (
            int i = 0;
            i < count;
            i++
        ) {

            copy[i] =
                amplitudes[i];
        }


        envPressure[used] =
            center;


        rawEnvelope[used] =
            medianFloat(
                copy,
                count
            );


        samplesPerPoint[used] =
            count;


        used++;
    }


    // --------------------------------------------------------
    // LIGHT SMOOTHING
    // --------------------------------------------------------

    for (
        int i = 0;
        i < used;
        i++
    ) {

        float sum =
            rawEnvelope[i] *
            2.0f;


        float weight =
            2.0f;


        if (
            i > 0
            &&
            fabs(
                envPressure[
                    i - 1
                ]
                -
                envPressure[i]
            )
            <=
            5.1f
        ) {

            sum +=
                rawEnvelope[
                    i - 1
                ];


            weight +=
                1.0f;
        }


        if (
            i <
            used - 1
            &&
            fabs(
                envPressure[
                    i + 1
                ]
                -
                envPressure[i]
            )
            <=
            5.1f
        ) {

            sum +=
                rawEnvelope[
                    i + 1
                ];


            weight +=
                1.0f;
        }


        smoothEnvelope[i] =
            sum /
            weight;
    }


    return used;
}


// ============================================================
// ISOTONIC INCREASING
// ============================================================

void isotonicIncreasing(
    const float input[],
    int count,
    float output[]
) {

    if (
        count <= 0
    ) {

        return;
    }


    float blockValue[
        MAX_ENV_POINTS
    ];


    int blockStart[
        MAX_ENV_POINTS
    ];


    int blockEnd[
        MAX_ENV_POINTS
    ];


    int blockWeight[
        MAX_ENV_POINTS
    ];


    int blocks =
        0;


    for (
        int i = 0;
        i < count;
        i++
    ) {

        blockValue[blocks] =
            input[i];


        blockStart[blocks] =
            i;


        blockEnd[blocks] =
            i;


        blockWeight[blocks] =
            1;


        blocks++;


        while (
            blocks >= 2
            &&
            blockValue[
                blocks - 2
            ]
            >
            blockValue[
                blocks - 1
            ]
        ) {

            int left =
                blocks - 2;


            int right =
                blocks - 1;


            int combinedWeight =
                blockWeight[left]
                +
                blockWeight[right];


            float combinedValue =
                (
                    blockValue[left] *
                    blockWeight[left]
                    +
                    blockValue[right] *
                    blockWeight[right]
                )
                /
                combinedWeight;


            blockValue[left] =
                combinedValue;


            blockEnd[left] =
                blockEnd[right];


            blockWeight[left] =
                combinedWeight;


            blocks--;
        }
    }


    for (
        int b = 0;
        b < blocks;
        b++
    ) {

        for (
            int i =
                blockStart[b];

            i <=
                blockEnd[b];

            i++
        ) {

            output[i] =
                blockValue[b];
        }
    }
}


// ============================================================
// ISOTONIC DECREASING
// ============================================================

void isotonicDecreasing(
    const float input[],
    int count,
    float output[]
) {

    float inverted[
        MAX_ENV_POINTS
    ];


    float fittedInverted[
        MAX_ENV_POINTS
    ];


    for (
        int i = 0;
        i < count;
        i++
    ) {

        inverted[i] =
            -input[i];
    }


    isotonicIncreasing(
        inverted,
        count,
        fittedInverted
    );


    for (
        int i = 0;
        i < count;
        i++
    ) {

        output[i] =
            -fittedInverted[i];
    }
}


// ============================================================
// BUILD MONOTONIC ENVELOPE
// ============================================================

void buildMonotonicEnvelope(
    const float smoothEnvelope[],
    int usedPoints,
    int mapIndex,
    float fittedEnvelope[]
) {

    for (
        int i = 0;
        i < usedPoints;
        i++
    ) {

        fittedEnvelope[i] =
            smoothEnvelope[i];
    }


    float mapAmplitude =
        smoothEnvelope[
            mapIndex
        ];


    // --------------------------------------------------------
    // HIGH-PRESSURE / SYS SIDE
    // --------------------------------------------------------

    if (
        mapIndex > 0
    ) {

        float preInput[
            MAX_ENV_POINTS
        ];


        float preOutput[
            MAX_ENV_POINTS
        ];


        for (
            int i = 0;
            i < mapIndex;
            i++
        ) {

            preInput[i] =
                smoothEnvelope[i];
        }


        isotonicIncreasing(
            preInput,
            mapIndex,
            preOutput
        );


        for (
            int i = 0;
            i < mapIndex;
            i++
        ) {

            fittedEnvelope[i] =
                min(
                    preOutput[i],
                    mapAmplitude
                );
        }
    }


    fittedEnvelope[
        mapIndex
    ] =
        mapAmplitude;


    // --------------------------------------------------------
    // LOW-PRESSURE / DIA SIDE
    // --------------------------------------------------------

    int postCount =
        usedPoints
        -
        mapIndex
        -
        1;


    if (
        postCount > 0
    ) {

        float postInput[
            MAX_ENV_POINTS
        ];


        float postOutput[
            MAX_ENV_POINTS
        ];


        for (
            int i = 0;
            i < postCount;
            i++
        ) {

            postInput[i] =
                smoothEnvelope[
                    mapIndex +
                    1 +
                    i
                ];
        }


        isotonicDecreasing(
            postInput,
            postCount,
            postOutput
        );


        for (
            int i = 0;
            i < postCount;
            i++
        ) {

            fittedEnvelope[
                mapIndex +
                1 +
                i
            ] =
                min(
                    postOutput[i],
                    mapAmplitude
                );
        }
    }
}


// ============================================================
// PRINT ENVELOPE
// ============================================================

void printEnvelope(
    float pressure[],
    float rawEnvelope[],
    float smoothEnvelope[],
    float fittedEnvelope[],
    int samplesPerPoint[],
    int count
) {

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " V8 MONOTONIC OSCILLOMETRIC ENVELOPE"
    );

    Serial.println(
        "========================================"
    );


    for (
        int i = 0;
        i < count;
        i++
    ) {

        Serial.print(
            "P="
        );

        Serial.print(
            pressure[i],
            1
        );


        Serial.print(
            " RAW="
        );

        Serial.print(
            rawEnvelope[i],
            3
        );


        Serial.print(
            " SMOOTH="
        );

        Serial.print(
            smoothEnvelope[i],
            3
        );


        Serial.print(
            " FIT="
        );

        Serial.print(
            fittedEnvelope[i],
            3
        );


        Serial.print(
            " N="
        );

        Serial.println(
            samplesPerPoint[i]
        );
    }
}


// ============================================================
// DIA CALCULATION
// ============================================================

float calculateDiaFromRatio(
    float envPressure[],
    float fittedEnvelope[],
    int usedPoints,
    int mapIndex,
    float maxAmplitude,
    float ratio
) {

    float threshold =
        maxAmplitude *
        ratio;


    for (
        int i =
            mapIndex + 1;

        i <
            usedPoints;

        i++
    ) {

        bool crossing =
            (
                fittedEnvelope[
                    i - 1
                ]
                >
                threshold
            )
            &&
            (
                fittedEnvelope[i]
                <=
                threshold
            );


        if (
            !crossing
        ) {

            continue;
        }

        if (!envelopePointsAdjacent(envPressure[i - 1], envPressure[i])) {
            return NAN;
        }


        // Need additional envelope points below threshold.
        if (
            i +
            DIA_CONFIRM_POINTS
            >=
            usedPoints
        ) {

            continue;
        }


        bool confirmed =
            true;


        for (
            int j = 1;
            j <= DIA_CONFIRM_POINTS;
            j++
        ) {

            if (!envelopePointsAdjacent(envPressure[i + j - 1], envPressure[i + j])) {
                confirmed = false;
                break;
            }

            if (
                fittedEnvelope[
                    i + j
                ]
                >
                threshold
            ) {

                confirmed =
                    false;


                break;
            }
        }


        if (
            !confirmed
        ) {

            continue;
        }


        return
            interpolatePressure(
                envPressure[
                    i - 1
                ],

                fittedEnvelope[
                    i - 1
                ],

                envPressure[i],

                fittedEnvelope[i],

                threshold
            );
    }


    return NAN;
}


// ============================================================
// DIA CANDIDATE TABLE
// ============================================================

void calculateAndPrintDiaCandidates(
    float envPressure[],
    float fittedEnvelope[],
    int usedPoints,
    int mapIndex,
    float maxAmplitude
) {

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " DIA RATIO DIAGNOSTICS"
    );

    Serial.println(
        "========================================"
    );


    for (
        int i = 0;
        i < DIA_CANDIDATE_COUNT;
        i++
    ) {

        float ratio =
            DIA_CANDIDATE_RATIOS[i];


        float dia =
            calculateDiaFromRatio(
                envPressure,
                fittedEnvelope,
                usedPoints,
                mapIndex,
                maxAmplitude,
                ratio
            );


        diaCandidateValues[i] =
            dia;


        Serial.print(
            "Ratio "
        );

        Serial.print(
            ratio,
            2
        );

        Serial.print(
            " -> DIA "
        );


        if (
            isnan(dia)
        ) {

            Serial.println(
                "NO CONFIRMED CROSSING"
            );

        } else {

            Serial.print(
                dia,
                1
            );

            Serial.println(
                " mmHg"
            );
        }
    }


    Serial.println(
        "========================================"
    );
}


// ============================================================
// SYS CALCULATION
// ============================================================

float calculateSys(
    float envPressure[],
    float fittedEnvelope[],
    int mapIndex,
    float maxAmplitude
) {

    float threshold =
        maxAmplitude *
        SYS_RATIO;


    for (
        int i = 1;
        i <= mapIndex;
        i++
    ) {

        if (
            fittedEnvelope[
                i - 1
            ]
            <
            threshold
            &&
            fittedEnvelope[i]
            >=
            threshold
        ) {

            if (!envelopePointsAdjacent(envPressure[i - 1], envPressure[i])) {
                return NAN;
            }

            return
                interpolatePressure(
                    envPressure[
                        i - 1
                    ],

                    fittedEnvelope[
                        i - 1
                    ],

                    envPressure[i],

                    fittedEnvelope[i],

                    threshold
                );
        }
    }


    return NAN;
}


// ============================================================
// PEAK SMOOTHING FOR PULSE
// ============================================================

void createPeakSmoothedEnvelope(
    float output[]
) {

    for (
        int i = 0;
        i < peakCount;
        i++
    ) {

        float sum =
            0.0f;


        int count =
            0;


        for (
            int j = i - 1;
            j <= i + 1;
            j++
        ) {

            if (
                j >= 0
                &&
                j < peakCount
            ) {

                sum +=
                    peakAmplitude[j];


                count++;
            }
        }


        output[i] =
            sum /
            count;
    }
}


// ============================================================
// PULSE CALCULATION
// ============================================================

float calculatePulse() {

    if (
        peakCount < 4
    ) {

        return NAN;
    }


    float envelope[
        MAX_PEAKS
    ];


    createPeakSmoothedEnvelope(
        envelope
    );


    float maxAmplitude =
        0.0f;


    for (
        int i = 0;
        i < peakCount;
        i++
    ) {

        if (
            envelope[i] >
            maxAmplitude
        ) {

            maxAmplitude =
                envelope[i];
        }
    }


    float intervals[
        MAX_PEAKS
    ];


    int intervalCount =
        0;


    for (
        int i = 1;
        i < peakCount;
        i++
    ) {

        if (
            envelope[
                i - 1
            ]
            <
            maxAmplitude *
            0.40f
            ||
            envelope[i]
            <
            maxAmplitude *
            0.40f
        ) {

            continue;
        }


        unsigned long interval =
            peakTime[i]
            -
            peakTime[
                i - 1
            ];


        if (
            interval >=
            MIN_BEAT_INTERVAL_MS
            &&
            interval <=
            MAX_BEAT_INTERVAL_MS
        ) {

            intervals[
                intervalCount
            ] =
                (float)interval;


            intervalCount++;


            if (
                intervalCount >=
                MAX_PEAKS
            ) {

                break;
            }
        }
    }


    if (
        intervalCount < 2
    ) {

        return NAN;
    }


    float medianInterval =
        medianFloat(
            intervals,
            intervalCount
        );


    if (
        isnan(
            medianInterval
        )
        ||
        medianInterval <=
        0.0f
    ) {

        return NAN;
    }


    return
        60000.0f /
        medianInterval;
}


// ============================================================
// FINAL OSCILLOMETRIC ANALYSIS
// ============================================================

bool analyzeMeasurement(
    float &systolic,
    float &diastolic,
    float &mapPressure,
    float &pulseBpm,
    float &maxAmplitude,
    int &usedPoints
) {

    measurementFailureReason = nullptr;

    systolic =
        NAN;


    diastolic =
        NAN;


    mapPressure =
        NAN;


    pulseBpm =
        NAN;


    maxAmplitude =
        0.0f;


    usedPoints =
        0;


    if (missedSampleSlots > 0) {
        return qualityFailure("sampling_overrun");
    }

    if (
        peakCount < 8
    ) {

        Serial.println(
            "QUALITY FAIL: Not enough peaks."
        );


        return qualityFailure("not_enough_peaks");
    }


    float envPressure[
        MAX_ENV_POINTS
    ];


    float rawEnvelope[
        MAX_ENV_POINTS
    ];


    float smoothEnvelope[
        MAX_ENV_POINTS
    ];


    float fittedEnvelope[
        MAX_ENV_POINTS
    ];


    int samplesPerPoint[
        MAX_ENV_POINTS
    ];


    usedPoints =
        buildOverlappingEnvelope(
            envPressure,
            rawEnvelope,
            smoothEnvelope,
            samplesPerPoint
        );


    if (
        usedPoints < 12
    ) {

        Serial.println(
            "QUALITY FAIL: Too few envelope points."
        );


        return qualityFailure("too_few_envelope_points");
    }


    // ========================================================
    // FIND MAP
    // ========================================================

    int mapIndex =
        -1;


    for (
        int i = 0;

        i <
            usedPoints;

        i++
    ) {

        if (
            mapIndex < 0
            ||
            smoothEnvelope[i] >
            maxAmplitude
        ) {

            maxAmplitude =
                smoothEnvelope[i];


            mapIndex =
                i;
        }
    }


    if (
        mapIndex < MIN_POINTS_EACH_SIDE ||
        mapIndex >= usedPoints - MIN_POINTS_EACH_SIDE
    ) {

        Serial.println(
            "QUALITY FAIL: Envelope maximum lacks data on both sides."
        );


        return qualityFailure("map_not_bracketed");
    }


    mapPressure =
        envPressure[
            mapIndex
        ];


    // ========================================================
    // MONOTONIC FIT
    // ========================================================

    buildMonotonicEnvelope(
        smoothEnvelope,
        usedPoints,
        mapIndex,
        fittedEnvelope
    );


    maxAmplitude =
        fittedEnvelope[
            mapIndex
        ];


    printEnvelope(
        envPressure,
        rawEnvelope,
        smoothEnvelope,
        fittedEnvelope,
        samplesPerPoint,
        usedPoints
    );


    // ========================================================
    // SYS
    // ========================================================

    systolic =
        calculateSys(
            envPressure,
            fittedEnvelope,
            mapIndex,
            maxAmplitude
        );


    // ========================================================
    // DIA DIAGNOSTIC TABLE
    // ========================================================

    calculateAndPrintDiaCandidates(
        envPressure,
        fittedEnvelope,
        usedPoints,
        mapIndex,
        maxAmplitude
    );


    // ========================================================
    // FINAL DIA
    // ========================================================

    diastolic =
        calculateDiaFromRatio(
            envPressure,
            fittedEnvelope,
            usedPoints,
            mapIndex,
            maxAmplitude,
            FINAL_DIA_RATIO
        );


    // ========================================================
    // PULSE
    // ========================================================

    pulseBpm =
        calculatePulse();


    Serial.println();

    Serial.print(
        "MAP = "
    );

    Serial.print(
        mapPressure,
        1
    );

    Serial.print(
        " mmHg | Max fitted envelope = "
    );

    Serial.println(
        maxAmplitude,
        3
    );


    Serial.print(
        "SYS threshold = "
    );

    Serial.println(
        maxAmplitude *
        SYS_RATIO,
        3
    );


    Serial.print(
        "DIA threshold = "
    );

    Serial.println(
        maxAmplitude *
        FINAL_DIA_RATIO,
        3
    );


    // ========================================================
    // ONLINE / FINAL DIA COMPARISON
    // ========================================================

    diaConsistencyWarning =
        false;


    if (
        diaConfirmed
        &&
        !isnan(
            diastolic
        )
    ) {

        float difference =
            fabs(
                onlineDiaPressure -
                diastolic
            );


        Serial.print(
            "Online/final DIA difference = "
        );

        Serial.print(
            difference,
            1
        );

        Serial.println(
            " mmHg"
        );


        if (
            difference >
            MAX_ONLINE_FINAL_DIA_DIFFERENCE
        ) {

            diaConsistencyWarning =
                true;


            Serial.println(
                "QUALITY WARNING: Online and final DIA disagree."
            );
        }
    }


    // ========================================================
    // QUALITY CHECKS
    // ========================================================

    if (
        maxAmplitude <
        0.20f
    ) {

        Serial.println(
            "QUALITY FAIL: Weak oscillometric envelope."
        );


        return qualityFailure("weak_envelope");
    }


    if (
        isnan(
            systolic
        )
    ) {

        Serial.println(
            "QUALITY FAIL: No valid SYS crossing."
        );


        return qualityFailure("sys_crossing_missing");
    }


    if (
        isnan(
            diastolic
        )
    ) {

        Serial.println(
            "QUALITY FAIL: No confirmed DIA crossing."
        );


        return qualityFailure("dia_crossing_missing");
    }


    if (
        isnan(
            mapPressure
        )
    ) {

        Serial.println(
            "QUALITY FAIL: MAP invalid."
        );


        return qualityFailure("map_invalid");
    }


    if (
        isnan(
            pulseBpm
        )
    ) {

        Serial.println(
            "QUALITY FAIL: Pulse invalid."
        );


        return qualityFailure("pulse_invalid");
    }


    if (
        systolic <=
        mapPressure
    ) {

        Serial.println(
            "QUALITY FAIL: SYS <= MAP."
        );


        return qualityFailure("sys_not_above_map");
    }


    if (
        mapPressure <=
        diastolic
    ) {

        Serial.println(
            "QUALITY FAIL: MAP <= DIA."
        );


        return qualityFailure("map_not_above_dia");
    }


    if (
        systolic -
        mapPressure <
        MIN_SYS_MAP_GAP_MMHG
    ) {

        Serial.println(
            "QUALITY FAIL: SYS too close to MAP."
        );


        return qualityFailure("sys_map_gap");
    }


    if (
        mapPressure -
        diastolic <
        MIN_MAP_DIA_GAP_MMHG
    ) {

        Serial.println(
            "QUALITY FAIL: DIA too close to MAP."
        );


        return qualityFailure("map_dia_gap");
    }


    if (
        systolic -
        diastolic <
        MIN_PULSE_PRESSURE_MMHG
    ) {

        Serial.println(
            "QUALITY FAIL: Pulse pressure too narrow."
        );


        return qualityFailure("pulse_pressure_gap");
    }


    if (
        pulseBpm <
        40.0f
        ||
        pulseBpm >
        180.0f
    ) {

        Serial.println(
            "QUALITY FAIL: Pulse outside accepted range."
        );


        return qualityFailure("pulse_out_of_range");
    }


    return true;
}


// ============================================================
// JSON FLOAT
// ============================================================

void printJsonFloat(
    float value,
    int decimals
) {

    if (!isfinite(value)) {

        Serial.print(
            "null"
        );

    } else {

        Serial.print(
            value,
            decimals
        );
    }
}


// ============================================================
// FINAL RESULT
// ============================================================

void sendFinalResult(
    float systolic,
    float diastolic,
    float mapPressure,
    float pulse,
    float maxAmplitude,
    int usedPoints,
    bool valid
) {

    // A failed measurement has no publishable BP or pulse, even if the
    // intermediate algorithm produced plausible-looking numbers.
    if (valid && (!isfinite(systolic) || !isfinite(diastolic) ||
                  !isfinite(mapPressure) || !isfinite(pulse))) {
        valid = qualityFailure("nonfinite_result");
    }
    if (!valid) {
        if (measurementFailureReason == nullptr) {
            measurementFailureReason = "quality_check_failed";
        }
        systolic = diastolic = mapPressure = pulse = NAN;
        Serial.print("MEASUREMENT FAILED: ");
        Serial.println(measurementFailureReason);
    }
    // Keep the cycle state consistent if the final finite-value guard fails.
    bpSafety::valid = valid;
    if (!valid) bpSafety::reason = measurementFailureReason;

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " VITAL-HUB BP RESULT"
    );

    Serial.println(
        "========================================"
    );


    Serial.print(
        "SYS   : "
    );

    printJsonFloat(
        systolic,
        1
    );

    Serial.println(
        " mmHg"
    );


    Serial.print(
        "MAP   : "
    );

    printJsonFloat(
        mapPressure,
        1
    );

    Serial.println(
        " mmHg"
    );


    Serial.print(
        "DIA   : "
    );

    printJsonFloat(
        diastolic,
        1
    );

    Serial.println(
        " mmHg"
    );


    Serial.print(
        "PULSE : "
    );

    printJsonFloat(
        pulse,
        0
    );

    Serial.println(
        " BPM"
    );


    Serial.print(
        "Detected peaks         : "
    );

    Serial.println(
        peakCount
    );


    Serial.print(
        "Rejected reversals     : "
    );

    Serial.println(
        rejectedReversalPeaks
    );


    Serial.print(
        "Envelope points        : "
    );

    Serial.println(
        usedPoints
    );


    Serial.print(
        "Max fitted oscillation : "
    );

    Serial.print(
        maxAmplitude,
        3
    );

    Serial.println(
        " mmHg"
    );


    Serial.print(
        "SYS ratio              : "
    );

    Serial.println(
        SYS_RATIO,
        2
    );


    Serial.print(
        "FINAL DIA ratio        : "
    );

    Serial.println(
        FINAL_DIA_RATIO,
        2
    );


    Serial.print(
        "Algorithm valid        : "
    );

    Serial.println(
        valid ?
        "YES" :
        "NO"
    );


    if (
        diaConfirmed
    ) {

        Serial.print(
            "Online DIA candidate   : "
        );

        Serial.print(
            onlineDiaPressure,
            1
        );

        Serial.println(
            " mmHg"
        );
    }


    Serial.print(
        "DIA consistency warning: "
    );

    Serial.println(
        diaConsistencyWarning ?
        "YES" :
        "NO"
    );


    // ========================================================
    // JSON RESULT FOR RASPBERRY PI / WEB APP
    // ========================================================

    Serial.print(
        valid ? "{\"status\":\"complete\"" : "{\"status\":\"error\""
    );

    Serial.print(",\"firmware\":\"8.2.2\",\"reason\":");
    if (valid) {
        Serial.print("null");
    } else {
        Serial.print('"');
        Serial.print(measurementFailureReason);
        Serial.print('"');
    }
    Serial.print(",\"build\":\"2026-11-13-retry-1\"");
    Serial.print(",\"adc_samples_per_read\":");
    Serial.print(BP_WAVE_SAMPLES);
    Serial.print(",\"max_adc_read_us\":");
    Serial.print(bpMaxReadUs);
    Serial.print(",\"valve_pulses\":");
    Serial.print(bpDeflation.pulses);
    Serial.print(",\"vent_opportunities_held\":");
    Serial.print(bpDeflation.heldOpportunities);
    Serial.print(",\"missed_sample_slots\":");
    Serial.print(missedSampleSlots);
    Serial.print(",\"skipped_live_frames\":");
    Serial.print(droppedLiveFrames);


    Serial.print(
        ",\"systolic_mmhg\":"
    );

    printJsonFloat(
        systolic,
        1
    );


    Serial.print(
        ",\"diastolic_mmhg\":"
    );

    printJsonFloat(
        diastolic,
        1
    );


    Serial.print(
        ",\"map_mmhg\":"
    );

    printJsonFloat(
        mapPressure,
        1
    );


    Serial.print(
        ",\"pulse_bpm\":"
    );

    printJsonFloat(
        pulse,
        0
    );


    Serial.print(
        ",\"peaks_detected\":"
    );

    Serial.print(
        peakCount
    );


    Serial.print(
        ",\"rejected_reversal_peaks\":"
    );

    Serial.print(
        rejectedReversalPeaks
    );


    Serial.print(
        ",\"envelope_points\":"
    );

    Serial.print(
        usedPoints
    );


    Serial.print(
        ",\"online_dia_candidate\":"
    );


    if (
        valid &&
        diaConfirmed
    ) {

        Serial.print(
            onlineDiaPressure,
            1
        );

    } else {

        Serial.print(
            "null"
        );
    }


    Serial.print(
        ",\"dia_consistency_warning\":"
    );

    Serial.print(
        diaConsistencyWarning ?
        "true" :
        "false"
    );


    Serial.print(
        ",\"measurement_valid\":"
    );

    Serial.print(
        valid ?
        "true" :
        "false"
    );


    Serial.print(
        ",\"clinical_validated\":false"
    );


    Serial.println(
        ",\"prototype\":true}"
    );
}


// ============================================================
// AUTOMATIC BP MEASUREMENT
// ============================================================

// Record sensor response to sparse valve events or a closed-valve hold. No pulse
// estimator runs here, and a bench trace can never become a medical result.
// Service the short valve opening even while a longer ADC burst is running.
void serviceBenchValve(unsigned long now, unsigned long &lastVent) {
    if (valvePulseActive && now - valvePulseStartedMs >= BENCH_VENT_PULSE_MS) {
        valveClose();
        valvePulseActive = false;
        artifactIgnoreUntil = now + VALVE_ARTIFACT_IGNORE_MS;
        artifactWindowActive = true;
        lastVent = now;
    }
}

uint32_t benchMaxReadUs = 0;

bool captureBenchSteps(bool average64 = false, bool holdClosed = false) {
    pumpOff();
    valveClose();
    resetWaveformFilter(readPressure());
    benchPulseCount = 0;
    benchMaxReadUs = 0;
    benchEndReason = "duration_complete";
    unsigned long start = millis();
    unsigned long lastVent = start;
    unsigned long lastJson = start;
    unsigned long nextSampleUs = micros();
    float pressure = cuffBaseline;

    while (millis() - start < BENCH_CAPTURE_TIME_MS) {
        if (emergencyStopRequested()) {
            safeState();
            sendAbortJSON("emergency_stop");
            return false;
        }
        unsigned long now = millis();
        serviceBenchValve(now, lastVent);
        unsigned long sampleUs = micros();
        if (waveformSampleDue(sampleUs, nextSampleUs)) {
            uint32_t readStart = (uint32_t)micros();
            if (average64) {
                uint32_t totalMv = 0;
                for (int j = 0; j < 64; ++j) {
                    if (emergencyStopRequested()) {
                        safeState();
                        sendAbortJSON("emergency_stop");
                        return false;
                    }
                    serviceBenchValve(millis(), lastVent);
                    totalMv += analogReadMilliVolts(PRESSURE_PIN);
                }
                serviceBenchValve(millis(), lastVent);
                pressure = voltageToMmHg(totalMv / 64000.0f);
            } else {
                pressure = readWavePressure();
            }
            uint32_t readUs = (uint32_t)micros() - readStart;
            if (readUs > benchMaxReadUs) benchMaxReadUs = readUs;
            now = millis();
            if (!isfinite(pressure) || pressure >= BENCH_PRESSURE_LIMIT_MMHG) {
                safeState();
                sendAbortJSON("bench_pressure_limit");
                return false;
            }
            bool allowed = now - start >= 1200 && peakRecordingAllowed(now);
            captureWaveTrace(pressure, sampleUs, allowed);
            if (pressure <= BENCH_END_MMHG) {
                benchEndReason = "release_endpoint";
                safeState();
                return true;
            }
        }
        if (!valvePulseActive && now - lastJson >= 500) {
            sendDeflationLiveJSON(pressure, holdClosed ? "bench_hold64" : (average64 ? "bench_steps64" : "bench_steps"));
            lastJson = now;
        }
        if (!holdClosed && !valvePulseActive && now - lastVent >= BENCH_VENT_INTERVAL_MS) {
            valveOpen();
            valvePulseActive = true;
            valvePulseStartedMs = millis();
            ++benchPulseCount;
        }
    }
    safeState();
    return true;
}

void runBenchSteps(bool average64 = false, bool holdClosed = false) {
    Serial.println(holdClosed ? "BENCH HOLD: OFF-ARM STATIONARY OBJECT ONLY; NO BP RESULT." : "BENCH STEPS: OFF-ARM STATIONARY OBJECT ONLY; NO BP RESULT.");
    if (holdClosed) Serial.println("Pump stops after inflation; valve stays CLOSED during capture, then releases automatically.");
    Serial.println("Target 120 mmHg; limit 130 mmHg; capture at most 18 seconds.");
    Serial.println(average64 ? "Capture averaging: 64 ADC readings; normal BP mode unchanged." : "Capture averaging: 4 ADC readings.");
    if (!performAutoZero()) {
        sendAbortJSON("zero_failed");
        return;
    }
    if (!inflateCuff(BENCH_INFLATION_TARGET_MMHG, BENCH_PRESSURE_LIMIT_MMHG)) return;
    bool previousTraceEnabled = waveTraceEnabled;
    waveTraceEnabled = true;
    bool completed = captureBenchSteps(average64, holdClosed);
    safeState();
    if (completed) {
        Serial.print("{\"status\":\"bench_complete\",\"firmware\":\"8.2.2\",");
        Serial.print("\"reason\":\"bench_capture_only\",\"end_condition\":\"");
        Serial.print(benchEndReason);
        Serial.print("\",\"valve_pulses\":");
        Serial.print(benchPulseCount);
        Serial.print(",\"capture_mode\":\"");
        Serial.print(holdClosed ? "closed_valve_hold" : "sparse_valve_steps");
        Serial.print("\"");
        Serial.print(",\"adc_samples_per_read\":");
        Serial.print(average64 ? 64 : WAVE_SAMPLES);
        Serial.print(",\"max_adc_read_us\":");
        Serial.print(benchMaxReadUs);
        Serial.print(",\"missed_sample_slots\":");
        Serial.print(missedSampleSlots);
        Serial.print(",\"skipped_live_frames\":");
        Serial.print(droppedLiveFrames);
        Serial.print(",\"systolic_mmhg\":null,\"diastolic_mmhg\":null,\"map_mmhg\":null,");
        Serial.print("\"pulse_bpm\":null,\"online_dia_candidate\":null,");
        Serial.println("\"measurement_valid\":false,\"clinical_validated\":false,\"prototype\":true}");
    }
    dumpWaveTrace();
    waveTraceEnabled = previousTraceEnabled;
}

// No actuator is ever energized by this diagnostic. Data is buffered until
// acquisition finishes, even if the serial transmitter has no space.
const char *captureBenchNoise(bool compare = false) {
    safeState();
    noiseTraceCount = 0;
    noiseTraceOverflow = false;
    missedSampleSlots = 0;
    uint32_t startUs = (uint32_t)micros();
    unsigned long nextSampleUs = startUs;
    while (true) {
        uint32_t sampleUs = (uint32_t)micros();
        if ((uint32_t)(sampleUs - startUs) >= NOISE_CAPTURE_TIME_US) break;
        if (emergencyStopRequested()) return "emergency_stop";
        if (!waveformSampleDue(sampleUs, nextSampleUs)) continue;
        if (noiseTraceCount >= MAX_NOISE_SAMPLES) {
            noiseTraceOverflow = true;
            return "trace_buffer_full";
        }
        NoiseTraceSample entry = {};
        entry.elapsedUs = sampleUs - startUs;
        if (compare) {
            // Paired estimates from the SAME burst: first four vs all 64.
            // Min/max retain evidence of individual excursions hidden by averaging.
            uint32_t first4 = 0, total = 0;
            entry.minMv = UINT16_MAX;
            uint32_t burstStart = (uint32_t)micros();
            for (int j = 0; j < 64; ++j) {
                if (emergencyStopRequested()) return "emergency_stop";
                uint32_t mv = analogReadMilliVolts(PRESSURE_PIN);
                if (mv > UINT16_MAX) return "adc_value_out_of_range";
                if (j < 4) first4 += mv;
                total += mv;
                if (mv < entry.minMv) entry.minMv = (uint16_t)mv;
                if (mv > entry.maxMv) entry.maxMv = (uint16_t)mv;
            }
            entry.burstUs = (uint32_t)micros() - burstStart;
            entry.voltage = first4 / 4000.0f;
            entry.mean64 = total / 64000.0f;
        } else {
            entry.voltage = readWaveVoltage();
        }
        if (!isfinite(entry.voltage)) return "nonfinite_voltage";
        noiseTrace[noiseTraceCount++] = entry;
    }
    return "duration_complete";
}

void runBenchNoise(bool compare = false) {
    safeState();
    noiseTraceCount = 0;
    noiseTraceOverflow = false;
    missedSampleSlots = 0;
    Serial.println("BENCH NOISE: OFF-ARM; cuff fully vented; external pump/valve supply DISCONNECTED.");
    Serial.println("Pump OFF, valve OPEN. Settling 2.5 s, then 10 s of voltage capture; x aborts.");
    if (compare) Serial.println("ADC COMPARE: paired first-4 and mean-64 readings; diagnostic only.");
    unsigned long settleStart = millis();
    bool cancelled = false;
    while (millis() - settleStart < NOISE_SETTLE_TIME_MS) {
        if (emergencyStopRequested()) { cancelled = true; break; }
        delay(1);
    }
    const char *endReason = cancelled ? "emergency_stop" : captureBenchNoise(compare);
    safeState();
    bool completed = strcmp(endReason, "duration_complete") == 0;
    Serial.print("{\"status\":\"");
    Serial.print(completed ? "noise_complete" : "error");
    Serial.print("\",\"firmware\":\"8.2.2\",\"reason\":\"");
    Serial.print(completed ? "noise_capture_only" : endReason);
    Serial.print("\",\"end_condition\":\"");
    Serial.print(endReason);
    Serial.print("\",\"samples\":");
    Serial.print(noiseTraceCount);
    Serial.print(",\"adc_samples_per_read\":");
    Serial.print(compare ? 64 : WAVE_SAMPLES);
    Serial.print(",\"capture_mode\":\"");
    Serial.print(compare ? "paired_4_64" : "mean_4");
    Serial.print("\"");
    Serial.print(",\"missed_sample_slots\":");
    Serial.print(missedSampleSlots);
    Serial.print(",\"systolic_mmhg\":null,\"diastolic_mmhg\":null,\"map_mmhg\":null,");
    Serial.print("\"pulse_bpm\":null,\"online_dia_candidate\":null,");
    Serial.println("\"measurement_valid\":false,\"clinical_validated\":false,\"prototype\":true}");
    Serial.println(compare ? "ADC_COMPARE_BEGIN elapsed_us,mean4_v,mean64_v,min_mv,max_mv,burst_us" : "NOISE_TRACE_BEGIN elapsed_us,voltage_v");
    for (int i = 0; i < noiseTraceCount; ++i) {
        Serial.print(noiseTrace[i].elapsedUs);
        Serial.print(',');
        Serial.print(noiseTrace[i].voltage, 6);
        if (compare) {
            Serial.print(','); Serial.print(noiseTrace[i].mean64, 6);
            Serial.print(','); Serial.print(noiseTrace[i].minMv);
            Serial.print(','); Serial.print(noiseTrace[i].maxMv);
            Serial.print(','); Serial.print(noiseTrace[i].burstUs);
        }
        Serial.println();
    }
    Serial.print(compare ? "ADC_COMPARE_END overflow=" : "NOISE_TRACE_END overflow=");
    Serial.println(noiseTraceOverflow ? "true" : "false");
}

void runBPMeasurementBody() {

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " VITAL-HUB BP MEASUREMENT"
    );

    Serial.println(
        "========================================"
    );


    // --------------------------------------------------------
    // AUTOZERO
    // --------------------------------------------------------

    bpSafety::nearZero=false;
    bpSafety::phase=bpSafety::ZEROING;
    if (
        !performAutoZero()
    ) {

        sendAbortJSON(
            "zero_failed"
        );


        return;
    }


    // --------------------------------------------------------
    // INFLATION
    // --------------------------------------------------------

    cuffGuard.reset();cuffGuardActive=true;
    bpSafety::phase=bpSafety::INFLATING;
    if (
        !inflateCuff()
    ) {

        return;
    }


    pumpOff();

    valveClose();


    Serial.println(
        "Holding briefly..."
    );


    if (!holdBeforeMeasurement()) return;


    // --------------------------------------------------------
    // CONTROLLED DEFLATION
    // --------------------------------------------------------

    bpSafety::phase=bpSafety::MEASURING;
    bool completed =
        performDeflation();


    // --------------------------------------------------------
    // ALWAYS RELEASE CUFF
    // --------------------------------------------------------

    pumpOff();

    valveOpen();
    cuffGuardActive=false;
    bpSafety::phase=bpSafety::RELEASING;
    // Verify release before blocking serial diagnostics or publishing BP.
    if (!releaseAndVerify()) completed=false;
    if (emergencyStopRequested()) {
        bpSafety::valid=false;completed=false;sendAbortJSON("emergency_stop");
    }


    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " RAPID CUFF RELEASE"
    );

    Serial.println(
        "========================================"
    );


    // Detailed logs are available via the idle-only `diagnostics` command.
    // Do not delay the Pi's error/release handshake with a large UART dump.

    if (
        !completed
    ) {

        return;
    }

    // Diagnostics are emitted with the cuff open, so they cannot delay
    // waveform acquisition or valve closure.
    Serial.print("BP ADC readings per sample: ");
    Serial.println(BP_WAVE_SAMPLES);
    Serial.print("Maximum BP ADC read time (us): ");
    Serial.println(bpMaxReadUs);
    Serial.print("BP valve pulses: ");
    Serial.println(bpDeflation.pulses);
    Serial.print("BP vent opportunities held: ");
    Serial.println(bpDeflation.heldOpportunities);
    Serial.print("Missed sample slots: ");
    Serial.println(missedSampleSlots);
    for (int i = 0; i < peakCount; ++i) {
        Serial.print("PEAK T=");
        Serial.print(peakTime[i]);
        Serial.print(" ms P=");
        Serial.print(peakPressure[i], 1);
        Serial.print(" mmHg AMP=");
        Serial.println(peakAmplitude[i], 3);
    }


    // --------------------------------------------------------
    // FINAL ANALYSIS
    // --------------------------------------------------------

    Serial.println();

    Serial.println(
        "Analyzing oscillometric envelope..."
    );


    float systolic;
    float diastolic;
    float mapPressure;
    float pulse;
    float maxAmplitude;

    int usedPoints;


    bool valid =
        analyzeMeasurement(
            systolic,
            diastolic,
            mapPressure,
            pulse,
            maxAmplitude,
            usedPoints
        );


    if (emergencyStopRequested()) {
        bpSafety::valid=false;sendAbortJSON("emergency_stop");return;
    }
    bpSafety::valid=valid;
    if (!valid) bpSafety::reason=measurementFailureReason?measurementFailureReason:"measurement_failed";
    sendFinalResult(
        systolic,
        diastolic,
        mapPressure,
        pulse,
        maxAmplitude,
        usedPoints,
        valid
    );

    Serial.println("Detailed capture retained; send diagnostics while idle to inspect it.");
}

// Keep the valve physically open; never zero the sensor to simulate release.
bool releaseAndVerify() {
    safeState();cuffGuardActive=false;bpSafety::nearZero=false;
    idleReleaseConfirmation=ReleaseConfirmation();
    idleReleaseCheckedAt=(uint32_t)millis();
    bpSafety::phase=bpSafety::RELEASING;
    ReleaseConfirmation confirmation;
    uint32_t started=(uint32_t)millis();
    while ((uint32_t)(millis()-started)<10000) {
        float p=(readStableVoltage()-zeroVoltage)/VOLTS_PER_MMHG;
        bpSafety::observe(p,(uint32_t)millis());
        if (confirmation.update(p,(uint32_t)millis())) {
            bpSafety::nearZero=true;bpSafety::phase=bpSafety::RELEASED;
            return true;
        }
        delay(10);
    }
    bpSafety::valid=false;bpSafety::reason="release_unconfirmed";
    bpSafety::phase=bpSafety::RELEASE_FAILED;
    Serial.println("{\"status\":\"error\",\"reason\":\"release_unconfirmed\",\"prototype\":true}");
    return false;
}

// Separate event for the Pi: an error/result is not proof of cuff release.
void sendReleaseStatus() {
    Serial.print("{\"event\":\"cuff_release\",\"released\":");
    Serial.print(bpSafety::nearZero ? "true" : "false");
    Serial.print(",\"pressure_mmhg\":");
    printJsonFloat(bpSafety::pressure,2);
    Serial.print(",\"reason\":\"");Serial.print(bpSafety::reason);
    Serial.print("\",\"ready_for_start\":");
    Serial.print(!bpSafety::busy && !bpSafety::stop && bpSafety::nearZero &&
                 bpSafety::phase==bpSafety::RELEASED ? "true" : "false");
    Serial.println(",\"prototype\":true}");
}

// A release timeout ends the attempt, not the ability to recover. Monitor
// without blocking the serial loop; never automatically start another cycle.
void serviceIdleRelease() {
    if (bpSafety::busy || bpSafety::stop || bpSafety::phase!=bpSafety::RELEASE_FAILED)
        return;
    uint32_t now=(uint32_t)millis();
    if ((uint32_t)(now-idleReleaseCheckedAt)<50) return;
    // A long pause (for example a manual diagnostic) is not evidence of
    // continuous near-zero pressure; require a new observation window.
    if ((uint32_t)(now-idleReleaseCheckedAt)>150)
        idleReleaseConfirmation=ReleaseConfirmation();
    idleReleaseCheckedAt=now;
    safeState();
    float pressure=(readStableVoltage()-zeroVoltage)/VOLTS_PER_MMHG;
    bpSafety::observe(pressure,(uint32_t)millis());
    if (!idleReleaseConfirmation.update(pressure,(uint32_t)millis())) return;
    bpSafety::nearZero=true;bpSafety::phase=bpSafety::RELEASED;
    // The failed attempt remains invalid, even after successful release.
    bpSafety::valid=false;
    sendReleaseStatus();
    Serial.println("Ready for a new BP measurement. Send bp to start.");
}

void runBPMeasurement() {
    if (!bpSafety::reserve()) {
        Serial.println("BP busy or stop pending. Wait for cuff release.");return;
    }
    bpCycleActive=true;
    // Verify release using the existing calibration BEFORE allowing autozero.
    if (releaseAndVerify() && !emergencyStopRequested()) runBPMeasurementBody();
    if (bpSafety::stop) bpSafety::valid=false;
    if (bpSafety::phase!=bpSafety::RELEASED && bpSafety::phase!=bpSafety::RELEASE_FAILED)
        releaseAndVerify();
    // Analysis can take time. A failed/null result must finish with a fresh
    // pressure confirmation, not the sample taken before analysis began.
    if (!bpSafety::valid && bpSafety::phase==bpSafety::RELEASED)
        releaseAndVerify();
    safeState();cuffGuardActive=false;bpCycleActive=false;
    if (bpSafety::stop) bpSafety::valid=false;
    bpSafety::stop=false;
    // Commands queued during the previous cycle must not start another one.
    // A new `bp` is accepted only after the readiness event below.
    while (Serial.available()) Serial.read();
    bpSafety::busy=false;
    sendReleaseStatus();
    Serial.println(bpSafety::nearZero ?
        "Ready for a new BP measurement. Send bp to start." :
        "Waiting for confirmed cuff release; bp will retry the release check.");
}


// ============================================================
// MANUAL PRESSURE READING
// ============================================================

void showPressure() {

    float voltage =
        readStableVoltage();


    float pressure =
        voltageToMmHg(
            voltage
        );


    Serial.print(
        "Sensor VOUT : "
    );

    Serial.print(
        voltage,
        4
    );

    Serial.println(
        " V"
    );


    Serial.print(
        "Pressure    : "
    );

    Serial.print(
        pressure,
        1
    );

    Serial.println(
        " mmHg"
    );
}


// ============================================================
// MANUAL PUMP PULSE
// ============================================================

void shortPumpPulse() {

    float pressure =
        readPressure();


    if (
        pressure >=
        HARD_PRESSURE_LIMIT_MMHG
    ) {

        safeState();


        Serial.println(
            "Pressure limit."
        );


        return;
    }


    valveClose();

    delay(50);


    pumpOn();

    delay(40);

    pumpOff();


    delay(100);


    showPressure();
}


// ============================================================
// PRESSURE MONITOR
// ============================================================

void monitorPressure() {

    unsigned long start =
        millis();


    while (
        millis() -
        start <
        15000
    ) {

        float pressure =
            readPressure();


        Serial.print(
            "Pressure = "
        );

        Serial.print(
            pressure,
            1
        );

        Serial.println(
            " mmHg"
        );


        if (
            pressure >=
            HARD_PRESSURE_LIMIT_MMHG
        ) {

            safeState();

            return;
        }


        delay(150);
    }
}


// ============================================================
// MENU
// ============================================================

void printMenu() {

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " VITAL-HUB BP V8.2.2 QUALITY"
    );

    Serial.println(
        "========================================"
    );


    Serial.println();

    Serial.println(
        "bp        Start BP measurement"
    );

    Serial.println(
        "pressure  Read pressure"
    );

    Serial.println(
        "monitor   Monitor pressure"
    );

    Serial.println(
        "zero      Zero pressure sensor"
    );

    Serial.println(
        "p         Short pump pulse"
    );

    Serial.println(
        "close     Close valve"
    );

    Serial.println(
        "open      Open valve"
    );

    Serial.println(
        "safe      Pump OFF + valve OPEN"
    );

    Serial.println(
        "x         Emergency cuff release"
    );
    Serial.println("stop      Release and verify pressure (idle serial command; use x during a cycle)");

    Serial.println(
        "help      Show commands"
    );

    Serial.println("trace on  Capture raw waveform; retrieve with diagnostics while idle");
    Serial.println("diagnostics  Dump the last BP capture while fully released; no measurement");
    Serial.println("trace off Disable waveform capture (default)");
    Serial.println("bench_steps OFF-ARM ONLY: sparse valve pulses + raw capture; no BP");
    Serial.println("bench_steps64 OFF-ARM ONLY: same pressure test with 64-read averaging; no BP");
    Serial.println("bench_hold64 OFF-ARM ONLY: closed-valve hold for up to 18 s, then release; no BP");
    Serial.println("BP measurement uses 64-read averaging; comparison prototype, not clinically validated.");
    Serial.println("bench_noise OFF-ARM: vented voltage trace; no pump/valve actuation or BP");
    Serial.println("bench_compare OFF-ARM: compare 4/64 ADC averaging; no actuation or BP");


    Serial.println();

    Serial.println(
        "FINAL CONFIGURATION:"
    );


    Serial.print(
        "Pressure sensitivity : "
    );

    Serial.print(
        VOLTS_PER_MMHG,
        6
    );

    Serial.println(
        " V/mmHg"
    );


    Serial.print(
        "Inflation target     : "
    );

    Serial.print(
        INFLATION_TARGET_MMHG,
        0
    );

    Serial.println(
        " mmHg"
    );


    Serial.print(
        "Release endpoint     : "
    );

    Serial.print(
        CALIBRATION_END_MMHG,
        0
    );

    Serial.println(
        " mmHg"
    );


    Serial.print(
        "SYS ratio            : "
    );

    Serial.println(
        SYS_RATIO,
        2
    );


    Serial.print(
        "DIA ratio            : "
    );

    Serial.println(
        FINAL_DIA_RATIO,
        2
    );


    Serial.print(
        "Online DIA release   : "
    );

    Serial.println(
        ENABLE_DIA_EARLY_RELEASE ?
        "ENABLED" :
        "DISABLED"
    );


    Serial.println();
}


// ============================================================
// COMMAND PROCESSOR
// ============================================================

void processCommand(
    String command
) {

    command.trim();

    command.toLowerCase();


    if (
        command.length() ==
        0
    ) {

        return;
    }

    if (command == "trace on" || command == "trace off") {
        waveTraceEnabled = (command == "trace on");
        Serial.println(waveTraceEnabled ? "Waveform trace ON." : "Waveform trace OFF.");
        return;
    }

    if (command == "x" || command == "stop") {
        safeState();
        bpSafety::requestStop();
        Serial.println("SAFE: Emergency cuff release.");
        return;
    }

    if (command == "bp") { runBPMeasurement();return; }
    if (command == "diagnostics") {
        if (bpSafety::busy || bpSafety::stop || bpSafety::phase!=bpSafety::RELEASED ||
            !releaseAndVerify()) {
            Serial.println("Diagnostics unavailable until cuff release is confirmed.");
            return;
        }
        dumpAcquisitionDiagnostics();
        dumpWaveTrace();
        // Never replay a start queued while the diagnostic dump was printing.
        while (Serial.available()) Serial.read();
        return;
    }
    if (bpSafety::busy) {
        Serial.println("BP busy.");return;
    }
    bpSafety::busy=true;
    struct ManualReservation { ~ManualReservation() { bpSafety::busy=false; } } reservation;

    if (command == "bench_hold64") {
        runBenchSteps(true, true);
        return;
    }

    if (command == "bench_steps64") {
        runBenchSteps(true);
        return;
    }

    if (command == "bench_steps") {
        runBenchSteps();
        return;
    }

    if (command == "bench_compare") {
        runBenchNoise(true);
        return;
    }

    if (command == "bench_noise") {
        runBenchNoise();
        return;
    }


    if (
        command ==
        "pressure"
    ) {

        showPressure();

    } else if (
        command ==
        "monitor"
    ) {

        monitorPressure();

    } else if (
        command ==
        "zero"
    ) {

        performAutoZero();

    } else if (
        command ==
        "p"
    ) {

        shortPumpPulse();

    } else if (
        command ==
        "close"
    ) {

        pumpOff();

        valveClose();


        Serial.println(
            "Valve CLOSED."
        );

    } else if (
        command ==
        "open"
    ) {

        pumpOff();

        valveOpen();


        Serial.println(
            "Valve OPEN."
        );

    } else if (
        command ==
        "safe"
    ) {

        safeState();


        Serial.println(
            "SAFE: Pump OFF / Valve OPEN."
        );

    } else if (
        command ==
        "help"
    ) {

        printMenu();

    } else {

        Serial.println(
            "Unknown command."
        );
    }
}


// ============================================================
// SETUP
// ============================================================

void setup() {

    // ESP32 UART writes otherwise use no software TX buffer by default.
    Serial.setTxBufferSize(2048);

    Serial.begin(
        115200
    );


    delay(
        1000
    );


    pinMode(
        PUMP_PIN,
        OUTPUT
    );


    pinMode(
        VALVE_PIN,
        OUTPUT
    );


    pinMode(
        PRESSURE_PIN,
        INPUT
    );


    analogReadResolution(
        12
    );


    analogSetPinAttenuation(
        PRESSURE_PIN,
        ADC_11db
    );


    // Boot in safest state.
    safeState();


    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " VITAL-HUB BP V8.2.2 QUALITY READY"
    );
    Serial.println("BP build: 2026-11-13-retry-1");

    Serial.println(
        "========================================"
    );


    printMenu();
}


// ============================================================
// MAIN LOOP
// ============================================================

void loop() {

    serviceIdleRelease();

    if (bpSafety::stop) {
        bpSafety::valid=false;
        releaseAndVerify();
        bpSafety::stop=false;bpSafety::busy=false;
        sendReleaseStatus();
    }

    if (
        Serial.available()
    ) {

        String command =
            Serial.readStringUntil(
                '\n'
            );


        processCommand(
            command
        );
    }
}
