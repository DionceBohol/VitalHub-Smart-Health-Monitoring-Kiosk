#include <Arduino.h>
#include <math.h>

// ============================================================
// VITAL-HUB DIY BLOOD PRESSURE MONITOR
// V7 FINAL - FROZEN PROTOTYPE CONFIGURATION
//
// ESP32-WROOM-32
// XGZP6847A 0-40 kPa pressure sensor
//
// FINAL CURRENT SETTINGS:
//
// Pressure sensitivity : 0.009800 V/mmHg
// Default zero         : 0.3987 V
// Inflation target     : 170 mmHg
// Release endpoint     : 65 mmHg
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

// V7 release guard: prepared for bench validation; not clinically validated.
// These limits are engineering test settings, not proof of an empty cuff.
const float RELEASE_TOLERANCE_MMHG = 2.0f;
const unsigned long RELEASE_STABLE_MS = 1000;
const unsigned long RELEASE_TIMEOUT_MS = 15000;
bool releaseFaultLocked = false;
bool releaseCuffAndVerify();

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
const int WAVE_SAMPLES = 4;


// ============================================================
// PRESSURE SETTINGS
// ============================================================

const float INFLATION_TARGET_MMHG = 170.0f;

const float HARD_PRESSURE_LIMIT_MMHG = 190.0f;

// Current final controlled-deflation endpoint.
//
// Once pressure reaches ~65 mmHg,
// the valve opens fully.
const float CALIBRATION_END_MMHG = 65.0f;


// ============================================================
// DIA EARLY RELEASE
// ============================================================

// KEEP FALSE.
//
// We are using the reliable 65-mmHg release endpoint rather
// than allowing the online DIA estimate to release the cuff.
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
const float ENV_MIN_CENTER_MMHG = 67.5f;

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


// ============================================================
// INFLATION SETTINGS
// ============================================================

const unsigned long MAX_INFLATION_TIME_MS = 25000;

const unsigned long STALL_CHECK_INTERVAL_MS = 4000;

const float MIN_STALL_PRESSURE_GAIN = 5.0f;


// ============================================================
// DEFLATION CONTROL
// ============================================================

const unsigned long VENT_INTERVAL_MS = 500;

const float TARGET_DEFLATION_RATE = 3.0f;

const float MIN_DEFLATION_RATE = 2.5f;

const float MAX_DEFLATION_RATE = 3.5f;

const unsigned long RATE_CONTROL_INTERVAL_MS = 4000;

const unsigned long MAX_DEFLATION_TIME_MS = 55000;

const float RATE_BASELINE_ALPHA = 0.008f;

int ventTrimMs = 0;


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
}


// ============================================================
// EMERGENCY STOP
// ============================================================

bool emergencyStopRequested() {

    while (Serial.available()) {

        char c = Serial.read();

        if (
            c == 'x' ||
            c == 'X'
        ) {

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

    return
        voltageToMmHg(
            readStableVoltage()
        );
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

bool releaseCuffAndVerify() {
    safeState();
    const unsigned long start = millis();
    unsigned long lowSince = 0;
    unsigned long lastReport = 0;
    bool stable = false;
    while (millis() - start < RELEASE_TIMEOUT_MS) {
        safeState();
        const float voltage = readStableVoltage();
        // Use signed pressure: clamping a disconnected/negative sensor to zero
        // would falsely confirm release. Do not adjust zeroVoltage here.
        const float pressure = (voltage - zeroVoltage) / VOLTS_PER_MMHG;
        const bool plausible = isfinite(voltage) && voltage >= 0.25f && voltage <= 3.1f && isfinite(pressure);
        if (millis() - lastReport >= 250) {
            Serial.print("{\"status\":\"releasing\",\"pressure_mmhg\":");
            if (plausible) Serial.print(pressure, 1); else Serial.print("null");
            Serial.println(",\"prototype\":true}");
            lastReport = millis();
        }
        if (plausible && fabs(pressure) <= RELEASE_TOLERANCE_MMHG) {
            if (!stable) { stable = true; lowSince = millis(); }
            if (millis() - lowSince >= RELEASE_STABLE_MS) {
                // Discard queued commands; release never automatically restarts.
                while (Serial.available()) Serial.read();
                Serial.println("{\"status\":\"released\",\"prototype\":true}");
                return true;
            }
        } else { stable = false; }
        delay(20);
    }
    safeState();
    releaseFaultLocked = true;
    while (Serial.available()) Serial.read();
    Serial.println("{\"status\":\"error\",\"reason\":\"release_not_confirmed\",\"prototype\":true}");
    return false;
}

bool performAutoZero() {

    safeState();

    // Never re-zero trapped pressure and mistake the new offset for deflation.
    if (releaseFaultLocked || !releaseCuffAndVerify()) return false;


    Serial.println();

    Serial.println(
        "Releasing cuff..."
    );

    Serial.println(
        "Measuring atmospheric zero..."
    );


    delay(2500);


    uint32_t totalMv = 0;


    for (
        int i = 0;
        i < ZERO_SAMPLES;
        i++
    ) {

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

    // Stop/vent first, before printing or doing analysis. Keep the valve open
    // after returning, including if pressure never reaches the release band.
    safeState();
    Serial.print("{\"status\":\"error\",\"reason\":\"");
    Serial.print(reason);
    Serial.println("\",\"prototype\":true}");
    if (!releaseFaultLocked) releaseCuffAndVerify();
}


// ============================================================
// INFLATION
// ============================================================

bool inflateCuff() {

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


        // ----------------------------------------------------
        // HARD PRESSURE LIMIT
        // ----------------------------------------------------

        if (
            pressure >=
            HARD_PRESSURE_LIMIT_MMHG
        ) {

            Serial.println(
                "HARD PRESSURE LIMIT."
            );


            safeState();


            sendAbortJSON(
                "pressure_limit"
            );


            return false;
        }


        // ----------------------------------------------------
        // TARGET REACHED
        // ----------------------------------------------------

        if (
            pressure >=
            INFLATION_TARGET_MMHG
        ) {

            pumpOff();


            Serial.println();

            Serial.print(
                "Inflation complete: "
            );

            Serial.print(
                pressure,
                1
            );

            Serial.println(
                " mmHg"
            );


            return true;
        }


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

        delay(
            pumpPulse
        );

        pumpOff();

        delay(
            65
        );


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


        Serial.println();

        Serial.print(
            "ONLINE MAP region detected near "
        );

        Serial.print(
            onlineMapPressure,
            1
        );

        Serial.println(
            " mmHg"
        );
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


        Serial.println();

        Serial.print(
            "ONLINE DIA CANDIDATE = "
        );

        Serial.print(
            onlineDiaPressure,
            1
        );

        Serial.println(
            " mmHg"
        );


        if (
            !ENABLE_DIA_EARLY_RELEASE
        ) {

            Serial.println(
                "Early DIA release disabled."
            );
        }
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


        Serial.print(
            "REJECT PEAK: pressure reversal P="
        );

        Serial.print(
            pressure,
            1
        );

        Serial.print(
            " previous="
        );

        Serial.println(
            peakPressure[
                peakCount - 1
            ],
            1
        );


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


    Serial.print(
        "PEAK P="
    );

    Serial.print(
        pressure,
        1
    );

    Serial.print(
        " mmHg AMP="
    );

    Serial.print(
        amplitude,
        3
    );

    Serial.println(
        " mmHg"
    );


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


    bool outsideValveArtifact =
        timePrev1 >=
        artifactIgnoreUntil;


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
}


// ============================================================
// BASE VALVE PULSE
// ============================================================

int baseVentPulseForPressure(
    float pressure
) {

    if (
        pressure >
        145.0f
    ) {

        return 10;

    } else if (
        pressure >
        120.0f
    ) {

        return 13;

    } else if (
        pressure >
        100.0f
    ) {

        return 17;

    } else if (
        pressure >
        85.0f
    ) {

        return 21;

    } else if (
        pressure >
        70.0f
    ) {

        return 25;

    } else {

        return 29;
    }
}


// ============================================================
// CONTROLLED DEFLATION
// ============================================================

bool performDeflation() {

    Serial.println();

    Serial.println(
        "========================================"
    );

    Serial.println(
        " STAGE 2: CONTROLLED DEFLATION V7 FINAL"
    );

    Serial.println(
        "========================================"
    );


    pumpOff();

    valveClose();


    float startPressure =
        readPressure();


    resetWaveformFilter(
        startPressure
    );


    Serial.println(
        "Settling cuff pressure..."
    );


    unsigned long settleStart =
        millis();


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


        if (
            (long)(
                micros() -
                nextSampleUs
            ) >= 0
        ) {

            nextSampleUs +=
                SAMPLE_INTERVAL_US;


            float pressure =
                readWavePressure();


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


    unsigned long lastRateCheck =
        millis();


    float previousRatePressure =
        rateBaseline;


    ventTrimMs =
        0;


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


        // ----------------------------------------------------
        // PRESSURE / WAVEFORM SAMPLING
        // ----------------------------------------------------

        if (
            (long)(
                micros() -
                nextSampleUs
            ) >= 0
        ) {

            nextSampleUs +=
                SAMPLE_INTERVAL_US;


            float pressure =
                readWavePressure();


            processWaveformSample(
                pressure,
                now,
                true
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
            // FINAL 65-mmHg RELEASE ENDPOINT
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
            now -
            lastJson >=
            500
        ) {

            sendLiveJSON(
                "deflating",
                cuffBaseline
            );


            lastJson =
                now;
        }


        // ----------------------------------------------------
        // VALVE PULSE
        // ----------------------------------------------------

        if (
            now -
            lastVent >=
            VENT_INTERVAL_MS
        ) {

            int basePulse =
                baseVentPulseForPressure(
                    rateBaseline
                );


            int actualPulse =
                constrain(
                    basePulse +
                    ventTrimMs,
                    6,
                    45
                );


            valveOpen();


            delay(
                actualPulse
            );


            valveClose();


            artifactIgnoreUntil =
                millis()
                +
                VALVE_ARTIFACT_IGNORE_MS;


            lastVent =
                millis();
        }


        // ----------------------------------------------------
        // DEFLATION RATE CONTROL
        // ----------------------------------------------------

        if (
            now -
            lastRateCheck >=
            RATE_CONTROL_INTERVAL_MS
        ) {

            float elapsedSeconds =
                (
                    now -
                    lastRateCheck
                )
                /
                1000.0f;


            float pressureDrop =
                previousRatePressure -
                rateBaseline;


            float rate =
                pressureDrop /
                elapsedSeconds;


            Serial.println();

            Serial.print(
                "SMOOTH deflation rate: "
            );

            Serial.print(
                rate,
                2
            );

            Serial.print(
                " mmHg/s"
            );


            int basePulse =
                baseVentPulseForPressure(
                    rateBaseline
                );


            if (
                rate <
                1.8f
            ) {

                ventTrimMs +=
                    3;

            } else if (
                rate <
                MIN_DEFLATION_RATE
            ) {

                ventTrimMs +=
                    1;

            } else if (
                rate >
                4.2f
            ) {

                ventTrimMs -=
                    3;

            } else if (
                rate >
                MAX_DEFLATION_RATE
            ) {

                ventTrimMs -=
                    1;

            } else {

                Serial.print(
                    " | ON TARGET"
                );
            }


            ventTrimMs =
                constrain(
                    ventTrimMs,
                    -6,
                    12
                );


            int nextPulse =
                constrain(
                    basePulse +
                    ventTrimMs,
                    6,
                    45
                );


            Serial.print(
                " | next valve pulse="
            );

            Serial.print(
                nextPulse
            );

            Serial.println(
                " ms"
            );


            previousRatePressure =
                rateBaseline;


            lastRateCheck =
                now;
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


    for (
        float center =
            ENV_MAX_CENTER_MMHG;

        center >=
            ENV_MIN_CENTER_MMHG;

        center -=
            ENV_STEP_MMHG
    ) {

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
        " V7 MONOTONIC OSCILLOMETRIC ENVELOPE"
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


    if (
        peakCount < 8
    ) {

        Serial.println(
            "QUALITY FAIL: Not enough peaks."
        );


        return false;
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


        return false;
    }


    // ========================================================
    // FIND MAP
    // ========================================================

    int mapIndex =
        -1;


    for (
        int i =
            MIN_POINTS_EACH_SIDE;

        i <
            usedPoints -
            MIN_POINTS_EACH_SIDE;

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
        mapIndex < 0
    ) {

        Serial.println(
            "QUALITY FAIL: MAP not found."
        );


        return false;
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


        return false;
    }


    if (
        isnan(
            systolic
        )
    ) {

        Serial.println(
            "QUALITY FAIL: No valid SYS crossing."
        );


        return false;
    }


    if (
        isnan(
            diastolic
        )
    ) {

        Serial.println(
            "QUALITY FAIL: No confirmed DIA crossing."
        );


        return false;
    }


    if (
        isnan(
            mapPressure
        )
    ) {

        Serial.println(
            "QUALITY FAIL: MAP invalid."
        );


        return false;
    }


    if (
        isnan(
            pulseBpm
        )
    ) {

        Serial.println(
            "QUALITY FAIL: Pulse invalid."
        );


        return false;
    }


    if (
        systolic <=
        mapPressure
    ) {

        Serial.println(
            "QUALITY FAIL: SYS <= MAP."
        );


        return false;
    }


    if (
        mapPressure <=
        diastolic
    ) {

        Serial.println(
            "QUALITY FAIL: MAP <= DIA."
        );


        return false;
    }


    if (
        systolic -
        mapPressure <
        MIN_SYS_MAP_GAP_MMHG
    ) {

        Serial.println(
            "QUALITY FAIL: SYS too close to MAP."
        );


        return false;
    }


    if (
        mapPressure -
        diastolic <
        MIN_MAP_DIA_GAP_MMHG
    ) {

        Serial.println(
            "QUALITY FAIL: DIA too close to MAP."
        );


        return false;
    }


    if (
        systolic -
        diastolic <
        MIN_PULSE_PRESSURE_MMHG
    ) {

        Serial.println(
            "QUALITY FAIL: Pulse pressure too narrow."
        );


        return false;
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


        return false;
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

    if (
        isnan(
            value
        )
    ) {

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
        "{\"status\":\"complete\""
    );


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

void runBPMeasurement() {

    if (releaseFaultLocked) {
        safeState();
        Serial.println("{\"status\":\"error\",\"reason\":\"release_not_confirmed\",\"prototype\":true}");
        return;
    }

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


    delay(
        800
    );


    // --------------------------------------------------------
    // CONTROLLED DEFLATION
    // --------------------------------------------------------

    bool completed =
        performDeflation();


    // --------------------------------------------------------
    // ALWAYS RELEASE CUFF
    // --------------------------------------------------------

    pumpOff();

    valveOpen();

    if (!completed) return; // Abort handler already performed verified release.
    if (!releaseCuffAndVerify()) {
        sendAbortJSON("release_not_confirmed");
        return;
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


    if (
        !completed
    ) {

        return;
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


    if (!valid) {
        sendAbortJSON("no_valid_pulse_or_poor_cuff_signal");
        return;
    }

    sendFinalResult(
        systolic,
        diastolic,
        mapPressure,
        pulse,
        maxAmplitude,
        usedPoints,
        valid
    );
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
        " VITAL-HUB BP V7 FINAL"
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

    Serial.println(
        "help      Show commands"
    );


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

    if (command == "x") {
        safeState();
        releaseCuffAndVerify();
        return;
    }
    if (releaseFaultLocked && (command == "bp" || command == "p" || command == "close" || command == "zero")) {
        safeState();
        Serial.println("{\"status\":\"error\",\"reason\":\"release_not_confirmed\",\"prototype\":true}");
        return;
    }


    if (
        command.length() ==
        0
    ) {

        return;
    }


    if (
        command ==
        "bp"
    ) {

        runBPMeasurement();

    } else if (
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

    // Set actuator outputs to pump OFF / normally-open valve OPEN immediately.
    digitalWrite(PUMP_PIN, LOW);
    digitalWrite(VALVE_PIN, LOW);
    pinMode(PUMP_PIN, OUTPUT);
    pinMode(VALVE_PIN, OUTPUT);
    safeState();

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
        " VITAL-HUB BP V7 FINAL READY"
    );

    Serial.println(
        "========================================"
    );


    printMenu();
}


// ============================================================
// MAIN LOOP
// ============================================================

void loop() {

    if (releaseFaultLocked) safeState();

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
