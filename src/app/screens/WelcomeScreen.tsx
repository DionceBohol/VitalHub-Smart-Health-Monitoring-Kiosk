import { useNavigate } from "react-router";
import { Activity, QrCode, Scan } from "lucide-react";
import KioskLayout from "../components/KioskLayout";

export default function WelcomeScreen() {
  const navigate = useNavigate();
  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto flex h-full max-w-4xl flex-col justify-center rounded-3xl bg-white px-10 py-6 text-center shadow-xl">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl bg-blue-100">
          <QrCode className="h-11 w-11 text-blue-600" />
        </div>
        <h1 className="mt-4 text-3xl font-bold text-slate-900">Welcome to VitalHub</h1>
        <p className="mt-1 text-lg text-slate-600">Scan your QR code to begin your health check</p>
        <button
          onClick={() => navigate("/verify")}
          className="mx-auto mt-6 flex w-full max-w-2xl items-center justify-center gap-3 rounded-2xl bg-blue-600 py-4 text-xl font-bold text-white shadow-lg hover:bg-blue-700"
        >
          <Scan className="h-7 w-7" /> Tap to Scan QR Code
        </button>
        <div className="mt-6 grid grid-cols-3 gap-4 border-t border-slate-200 pt-5">
          {[
            ["1", "Scan QR Code", "Use the connected scanner"],
            ["2", "Take Measurements", "Follow each instruction"],
            ["3", "View Results", "Review your health check"],
          ].map(([number, title, detail]) => (
            <div key={number} className="rounded-2xl bg-slate-50 p-3">
              <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100 font-bold text-emerald-700">
                {number}
              </div>
              <h2 className="mt-2 font-bold text-slate-800">{title}</h2>
              <p className="mt-1 text-sm text-slate-500">{detail}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Activity className="h-4 w-4" /> Smart Health Monitoring Kiosk
        </div>
      </div>
    </KioskLayout>
  );
}
