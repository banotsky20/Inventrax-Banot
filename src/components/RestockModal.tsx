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
      <div className="bg-white rounded-lg max-w-md w-full p-6">
        <h2 className="text-lg font-medium mb-4">Restock {item.name}</h2>
        
        {error && (
          <div className="mb-4 bg-red-50 p-3 rounded-md flex items-start">
            <AlertCircle className="h-5 w-5 text-red-400 mr-2 mt-0.5" />
            <p className="text-sm text-red-700">{error}</p>
          </div>
        )}

        <form onSubmit={handleRestock} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700">Quantity to Add ({item.unit})</label>
            <input type="number" name="quantity" min="0.01" step="0.01" required className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Batch SKU (Optional)</label>
            <input type="text" name="sku" placeholder="Leave blank for auto-generate" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
            <p className="mt-1 text-xs text-gray-500">If blank, system will auto-generate based on last batch.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">Expiration Date (Optional)</label>
            <input type="date" name="expiration_date" className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm" />
          </div>
          <div className="mt-5 sm:mt-6 flex space-x-3">
            <button type="button" onClick={onClose} className="flex-1 bg-white py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
            <button type="submit" className="flex-1 bg-green-600 py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white hover:bg-green-700">Restock</button>
          </div>
        </form>
      </div>
    </div>
  );
}
