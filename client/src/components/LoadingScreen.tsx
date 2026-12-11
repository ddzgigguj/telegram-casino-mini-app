import { motion } from "framer-motion";
import { GsMark, GsWordmark } from "./gs/Logo";

export function LoadingScreen({ progress = 0 }: { progress?: number }) {
  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden"
      style={{ background: "radial-gradient(80% 55% at 50% 42%, #5b23a8 0%, #220d4b 55%, #0f0821 100%)" }}
      data-testid="loading-screen"
    >
      <div className="gs-rays" style={{ opacity: 0.12 }} />
      <motion.div className="relative" initial={{ scale: 0.4, rotate: -25, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 180, damping: 13 }}>
        <div className="gs-float"><GsMark className="w-32 h-32 drop-shadow-[0_12px_30px_rgba(246,189,74,.35)]" /></div>
      </motion.div>
      <motion.div className="relative mt-6" initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.2 }}>
        <GsWordmark className="text-[26px]" />
      </motion.div>
      <div className="relative mt-9 w-52 h-2.5 rounded-full bg-black/45 overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)}>
        <motion.div className="h-full rounded-full" style={{ background: "linear-gradient(90deg,#f09a2a,#ffe39a)" }} animate={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}
