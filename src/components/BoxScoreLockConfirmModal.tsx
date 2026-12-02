import React from 'react';
import { motion } from 'motion/react';
import { Lock, Unlock, AlertTriangle, Check, X, ShieldAlert } from 'lucide-react';

export interface BoxScoreLockConfirmModalProps {
  isOpen: boolean;
  mode: 'unlock' | 'overwrite_locked';
  teamName: string;
  teamSideLabel?: string;
  categoryLabel?: string;
  lockedBy?: string;
  reason?: string;
  isSubmitting?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export default function BoxScoreLockConfirmModal({
  isOpen,
  mode,
  teamName,
  teamSideLabel,
  categoryLabel = 'Bateo',
  lockedBy,
  reason,
  isSubmitting = false,
  onConfirm,
  onCancel,
}: BoxScoreLockConfirmModalProps) {
  if (!isOpen) return null;

  const isOverwrite = mode === 'overwrite_locked';

  return (
    <div
      className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[125] flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <motion.div
        initial={{ scale: 0.94, opacity: 0, y: 10 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        exit={{ scale: 0.94, opacity: 0, y: 10 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl space-y-5 text-slate-900 dark:text-white"
      >
        <div className="flex items-start gap-3.5">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
              isOverwrite
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            }`}
          >
            {isOverwrite ? <ShieldAlert className="w-6 h-6" /> : <Unlock className="w-6 h-6" />}
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-lg font-black uppercase tracking-tight leading-tight">
              {isOverwrite
                ? 'Box Score Protegido con Candado'
                : '¿Abrir candado de este Box Score?'}
            </h3>
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400 mt-1 truncate">
              {teamName} {teamSideLabel ? `(${teamSideLabel})` : ''} • {categoryLabel}
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-white rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200 font-medium leading-relaxed">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500 mt-0.5" />
          <div className="space-y-1">
            <p>
              {reason ||
                (isOverwrite
                  ? `El Box Score de ${teamName} tiene candado cerrado (🔒) para que no se borre ni se modifique al subir otros libros. ¿Deseas abrir el candado y reemplazarlo?`
                  : `El Box Score de ${teamName} está cerrado con candado (🔒) para proteger tus ajustes manuales contra modificaciones accidentales. ¿Estás seguro de abrir el candado para editarlo?`)}
            </p>
            {lockedBy && (
              <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                Bloqueado por: {lockedBy}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300">
          <Lock className="w-4 h-4 text-amber-500 shrink-0" />
          <span>
            {isOverwrite
              ? 'Si cancelas, el Box Score actual se conservará intacto.'
              : 'Cuando termines tus cambios podrás volver a cerrar el candado.'}
          </span>
        </div>

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="flex-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-3 px-4 rounded-xl transition-all text-xs uppercase tracking-wider cursor-pointer"
          >
            Mantener Candado 🔒
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onConfirm}
            className={`flex-1 text-white font-black py-3 px-4 rounded-xl transition-all text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
              isOverwrite
                ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                : 'bg-amber-600 hover:bg-amber-700 shadow-amber-600/20'
            }`}
          >
            <Check className="w-4 h-4" />
            <span>{isOverwrite ? 'Desbloquear y Reemplazar' : 'Sí, Abrir Candado 🔓'}</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}
