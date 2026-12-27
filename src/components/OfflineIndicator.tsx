import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-6 z-40 flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-950/95 px-4 py-2.5 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md">
      <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
      <span>Mode hors ligne — Les données enregistrées restent accessibles.</span>
    </div>
  );
};
