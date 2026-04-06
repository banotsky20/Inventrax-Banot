import React, { useState } from 'react';
import { Plus, AlertCircle } from 'lucide-react';
import { doc, updateDoc, arrayUnion, serverTimestamp, increment } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { logAudit } from '../utils/audit';
import { generateNextSku } from '../utils/sku';

interface RestockModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: any;
  type: 'raw' | 'finished';
}

export default function RestockModal({ isOpen, onClose, item, type }: RestockModalProps) {
  const [error, setError] = useState('');
  const { currentUser } = useAuth();

  const handleRestock = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const qty = Number(formData.get('quantity'));
    const expirationDate = formData.get('expiration_date') as string;
    const manualSku = formData.get('sku') as string;

    try {
      const itemRef = doc(db, type === 'raw' ? 'raw_materials' : 'finished_products', item.id);
      
      // FIFO logic: Add as new batch
      let sku = manualSku;
      if (!sku) {
        const lastBatch = item.batches && item.batches.length > 0 ? item.batches[item.batches.length - 1] : null;
        const seq = (item.next_sku_sequence || 1);
        sku = generateNextSku(item.name, lastBatch?.sku, seq);
      }

      const newBatch = {
        sku,
        quantity: qty,
        initial_quantity: qty,
        expiration_date: expirationDate || null,
        created_at: new Date().toISOString()
      };

      await updateDoc(itemRef, {
        quantity: increment(qty),
        next_sku_sequence: increment(1),
        batches: arrayUnion(newBatch),
        updated_at: serverTimestamp()
      });

      await logAudit('RESTOCK', type === 'raw' ? 'RAW_MATERIAL' : 'FINISHED_PRODUCT', item.id, item.name, `Restocked ${qty} ${item.unit} (SKU: ${sku})${expirationDate ? ` (Exp: ${expirationDate})` : ''}`, currentUser?.uid || 'unknown');

      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to restock');
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-gray-500 bg-opacity-75 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-xl max-w-md w-full p-5 sm:p-6 shadow-2xl">
        <h2 className="text-lg font-bold text-gray-900 mb-4">Restock {item.name}</h2>
        
        {error && (
          <div className="mb-4 bg-red-50 p-3 rounded-lg flex items-start border border-red-100">
            <AlertCircle className="h-5 w-5 text-red-500 mr-2 shrink-0" />
            <p className="text-sm text-red-700">{error}</p>
          </div>
        )}

        <form onSubmit={handleRestock} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Quantity to Add ({item.unit})</label>
            <input type="number" name="quantity" min="0.01" step="0.01" required className="block w-full border border-gray-200 rounded-xl py-2.5 px-4 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all" />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Batch SKU (Optional)</label>
            <input type="text" name="sku" placeholder="Auto-generate" className="block w-full border border-gray-200 rounded-xl py-2.5 px-4 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all" />
            <p className="mt-1 text-[10px] text-gray-400 italic">Leave blank for auto-generation.</p>
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Expiration Date (Optional)</label>
            <input type="date" name="expiration_date" className="block w-full border border-gray-200 rounded-xl py-2.5 px-4 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all" />
          </div>
          <div className="mt-6 flex flex-col sm:flex-row gap-3">
            <button type="button" onClick={onClose} className="order-2 sm:order-1 flex-1 bg-gray-100 py-2.5 px-4 rounded-xl text-sm font-bold text-gray-700 hover:bg-gray-200 transition-colors">Cancel</button>
            <button type="submit" className="order-1 sm:order-2 flex-1 bg-green-600 py-2.5 px-4 rounded-xl text-sm font-bold text-white hover:bg-green-700 shadow-lg shadow-green-600/20 transition-all">Restock</button>
          </div>
        </form>
      </div>
    </div>
  );
}
