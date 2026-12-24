import React from "react";
import { motion } from "motion/react";
import { Check } from "lucide-react";

interface KioskLayoutProps {
  children: React.ReactNode;
  showHeader?: boolean;
  showProgress?: boolean;
  currentStep?: number;
  totalSteps?: number;
  background?: "gradient" | "muted-blue";
}

/** Fixed 1024 × 600 kiosk canvas with no header or footer. */
export default function KioskLayout({
  children,
  showProgress = false,
  currentStep = 0,
  totalSteps = 6,
  background = "gradient",
}: KioskLayoutProps) {
  return (
    <div
      className={`h-screen w-screen overflow-hidden ${background === "muted-blue" ? "bg-[#d3dfec]" : "bg-gradient-to-br from-slate-50 via-blue-50 to-cyan-50"}`}
    >
      <main className="h-full w-full p-4 pb-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="h-full w-full"
        >
          {children}
        </motion.div>
      </main>
      {showProgress && (
        <nav
          aria-label="Health check progress"
          className="fixed bottom-2 left-1/2 z-20 w-[min(15rem,calc(100%-2rem))] -translate-x-1/2 rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 shadow-lg backdrop-blur"
        >
          <ol className="flex items-center">
            {Array.from({ length: totalSteps }, (_, index) => {
              const step = index + 1;
              const completed = step < currentStep;
              const current = step === currentStep;
              return (
                <li
                  key={step}
                  aria-current={current ? "step" : undefined}
                  className={`flex items-center ${step < totalSteps ? "flex-1" : ""}`}
                >
                  <span className="sr-only">
                    Step {step}
                    {completed ? ", completed" : current ? ", current" : ", upcoming"}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold transition-colors ${completed ? "border-blue-600 bg-blue-600 text-white" : current ? "border-blue-600 bg-blue-600 text-white ring-2 ring-blue-100" : "border-slate-300 bg-white text-slate-500"}`}
                  >
                    {completed ? <Check className="h-3 w-3" strokeWidth={3} /> : step}
                  </span>
                  {step < totalSteps && (
                    <span
                      aria-hidden="true"
                      className={`mx-1.5 h-0.5 flex-1 rounded-full transition-colors ${completed ? "bg-blue-600" : "bg-slate-200"}`}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      )}
    </div>
  );
}
