import { GoogleGenAI, Type, FunctionDeclaration } from "@google/genai";
import { collection, getDocs, doc, updateDoc, addDoc, serverTimestamp, getDoc, query, where } from "firebase/firestore";
import { db } from "../firebase";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// --- Function Declarations for AI Tools ---

const restockItemTool: FunctionDeclaration = {
  name: "restock_item",
  description: "Add new stock/batch to a raw material or finished product.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      itemId: { type: Type.STRING, description: "The ID of the material/product to restock." },
      quantity: { type: Type.NUMBER, description: "The amount to add." },
      unit: { type: Type.STRING, description: "The unit of measurement (e.g., kg, liters)." },
      price: { type: Type.NUMBER, description: "The cost per unit." },
      expiryDate: { type: Type.STRING, description: "Optional expiry date (YYYY-MM-DD)." },
      notes: { type: Type.STRING, description: "Any additional details." }
    },
    required: ["itemId", "quantity", "unit", "price"]
  }
};

const startProductionTool: FunctionDeclaration = {
  name: "start_production",
  description: "Start a new production run converting raw materials to finished products.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      productId: { type: Type.STRING, description: "The ID of the finished product being made." },
      quantity: { type: Type.NUMBER, description: "The target quantity to produce." },
      materialsUsed: { 
        type: Type.ARRAY, 
        items: {
          type: Type.OBJECT,
          properties: {
            materialId: { type: Type.STRING },
            quantity: { type: Type.NUMBER }
          }
        }
      }
    },
    required: ["productId", "quantity", "materialsUsed"]
  }
};

const updateUserRoleTool: FunctionDeclaration = {
  name: "update_user_role",
  description: "Change a user's role in the system.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      userId: { type: Type.STRING, description: "The unique ID of the user." },
      newRole: { type: Type.STRING, enum: ["Admin", "COO", "Inventory Manager", "Production Lead", "Shipper", "Staff"] }
    },
    required: ["userId", "newRole"]
  }
};

const tools = [{
  functionDeclarations: [
    restockItemTool,
    startProductionTool,
    updateUserRoleTool
  ]
}];

// --- AI Service Functions ---

export async function getInventorySummary() {
  const rawSnap = await getDocs(collection(db, "raw_materials"));
  const finishedSnap = await getDocs(collection(db, "finished_products"));
  const usersSnap = await getDocs(collection(db, "users"));
  
  const rawMaterials = rawSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const finishedProducts = finishedSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const users = usersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  
  return {
    rawMaterials,
    finishedProducts,
    users,
    rawCount: rawSnap.size,
    finishedCount: finishedSnap.size
  };
}

export async function askInventoryAssistant(question: string, summary: any, userId: string) {
  const prompt = `You are the Inventrax Smart Command Center. You have the power to manage the business.
  Current Inventory & Users:
  Raw Materials: ${JSON.stringify(summary.rawMaterials)}
  Finished Products: ${JSON.stringify(summary.finishedProducts)}
  Users: ${JSON.stringify(summary.users)}
  
  User ID asking: ${userId}
  
  If the user asks to "restock", "start production", or "change a role", use the provided tools.
  Always confirm the action details before executing if something is missing.
  
  Question: ${question}`;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
    config: {
      tools: tools
    }
  });

  // Handle Function Calls
  const functionCalls = response.functionCalls;
  if (functionCalls) {
    return { type: 'action', calls: functionCalls };
  }

  return { type: 'text', text: response.text };
}

// --- Action Executers ---

export async function executeRestock(args: any, userId: string) {
  const { itemId, quantity, unit, price, expiryDate, notes } = args;
  
  // 1. Add Batch
  const batchRef = await addDoc(collection(db, "batches"), {
    itemId,
    sku: `BATCH-${Date.now()}`,
    quantity,
    unit,
    price,
    expiryDate: expiryDate || null,
    receivedAt: serverTimestamp(),
    status: 'active'
  });

  // 2. Update Item Total
  const itemRef = doc(db, "raw_materials", itemId);
  const itemDoc = await getDoc(itemRef);
  if (itemDoc.exists()) {
    const currentQty = itemDoc.data().quantity || 0;
    await updateDoc(itemRef, { quantity: currentQty + quantity });
  }

  // 3. Log Action
  await addDoc(collection(db, "audit_logs"), {
    type: 'restock',
    itemId,
    itemName: itemDoc.exists() ? itemDoc.data().name : 'Unknown',
    quantity,
    unit,
    performedBy: userId,
    timestamp: serverTimestamp(),
    status: 'completed',
    notes: notes || 'AI Restock'
  });

  return `Successfully restocked ${quantity} ${unit} of ${itemDoc.exists() ? itemDoc.data().name : itemId}.`;
}

export async function executeUpdateRole(args: any, adminId: string) {
  const { userId, newRole } = args;
  const userRef = doc(db, "users", userId);
  await updateDoc(userRef, { role: newRole });
  
  await addDoc(collection(db, "audit_logs"), {
    type: 'user_update',
    targetUserId: userId,
    newRole,
    performedBy: adminId,
    timestamp: serverTimestamp(),
    status: 'completed',
    notes: 'AI Role Update'
  });

  return `Successfully updated user role to ${newRole}.`;
}

export async function executeStartProduction(args: any, userId: string) {
  const { productId, quantity, materialsUsed } = args;
  
  // 1. Create Production Run
  const runRef = await addDoc(collection(db, "production_runs"), {
    productId,
    targetQuantity: quantity,
    status: 'in-progress',
    startedBy: userId,
    startedAt: serverTimestamp(),
    materialsUsed
  });

  // 2. Deduct Raw Materials
  for (const mat of materialsUsed) {
    const matRef = doc(db, "raw_materials", mat.materialId);
    const matDoc = await getDoc(matRef);
    if (matDoc.exists()) {
      const currentQty = matDoc.data().quantity || 0;
      await updateDoc(matRef, { quantity: currentQty - mat.quantity });
    }
  }

  // 3. Log Action
  await addDoc(collection(db, "audit_logs"), {
    type: 'production_start',
    productId,
    quantity,
    performedBy: userId,
    timestamp: serverTimestamp(),
    status: 'completed',
    notes: 'AI Production Start'
  });

  return `Successfully started production run for ${quantity} units. Raw materials have been deducted.`;
}

export async function analyzeInventoryForAlerts(summary: any) {
  const prompt = `Analyze this inventory data and identify any critical low stock or anomalies:
  ${JSON.stringify(summary)}
  
  Return a JSON object with:
  - alerts: Array of strings describing low stock or anomalies
  - forecasting: A short forecast suggestion`;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
    }
  });

  return JSON.parse(response.text || "{}");
}
