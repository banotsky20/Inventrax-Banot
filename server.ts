import express from "express";
import path from "path";
import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";

// Initialize Firebase Admin
let db: any;
try {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || "{}");
  if (serviceAccount.project_id) {
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
    db = getFirestore();
  } else {
    console.warn("FIREBASE_SERVICE_ACCOUNT is missing or invalid. Admin features will be disabled.");
  }
} catch (e) {
  console.warn("Error initializing Firebase Admin:", e);
}

async function startServer() {
  const app = express();
  app.use(express.json());
  const PORT = 3000;

  // API routes
  app.post("/api/void-action", async (req, res) => {
    if (!db) {
      return res.status(500).json({ error: "Firebase Admin not initialized" });
    }
    const { logId, collectionName, userId, userRole, notes } = req.body;

    // 1. Check Permissions
    if (userRole !== 'admin' && userRole !== 'COO') {
      // Check if user is trying to void their own action
      const logRef = db.collection(collectionName).doc(logId);
      const logDoc = await logRef.get();
      if (!logDoc.exists || logDoc.data()?.performedBy !== userId) {
        return res.status(403).json({ error: "Permission Denied" });
      }
    }

    // 2. Transactional Void
    try {
      await db.runTransaction(async (transaction) => {
        const logRef = db.collection(collectionName).doc(logId);
        const logDoc = await transaction.get(logRef);
        
        if (!logDoc.exists || logDoc.data()?.status === 'voided') {
          throw new Error("Log not found or already voided");
        }

        const data = logDoc.data()!;
        
        // Revert inventory
        const itemRef = db.collection(data.itemCollection).doc(data.itemId);
        const itemDoc = await transaction.get(itemRef);
        
        if (itemDoc.exists) {
          const currentQty = itemDoc.data()?.quantity || 0;
          // If it was a shipment (outbound), add back. If production, remove.
          const adjustment = data.type === 'outbound' ? data.quantity : -data.quantity;
          transaction.update(itemRef, { quantity: currentQty + adjustment });
        }

        // Update log
        transaction.update(logRef, {
          status: 'voided',
          voidedBy: userId,
          voidedAt: admin.firestore.FieldValue.serverTimestamp(),
          voidNotes: notes
        });
      });
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
