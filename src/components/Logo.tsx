import React from 'react';
import { Factory } from 'lucide-react';

export default function Logo() {
  return (
    <div className="flex items-center gap-2">
      <div className="p-2 rounded-xl bg-gradient-to-br from-red-600 via-orange-500 to-yellow-500 shadow-lg shadow-red-500/30">
        <Factory className="h-6 w-6 text-white" />
      </div>
      <span className="text-xl font-display font-extrabold text-gray-900 tracking-tight">
        Inventrax
      </span>
    </div>
  );
}
