import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';

export const logAudit = async (
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RECEIVE' | 'PRODUCE' | 'SHIP' | 'RESTOCK',
  entityType: 'RAW_MATERIAL' | 'FINISHED_PRODUCT' | 'PRODUCTION_RUN' | 'SHIPMENT',
  entityId: string,
  entityName: string,
  details: string,
  userId: string,
  batchId?: string
) => {
  try {
    await addDoc(collection(db, 'audit_logs'), {
      action,
      entity_type: entityType,
      entity_id: entityId,
      entity_name: entityName,
      details,
      user_id: userId,
      timestamp: serverTimestamp(),
      batch_id: batchId || null
    });
  } catch (error) {
    console.error('Error logging audit:', error);
  }
};
