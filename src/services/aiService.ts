import { GoogleGenAI } from "@google/genai";
import { collection, getDocs, query, orderBy, limit } from "firebase/firestore";
import { db } from "../firebase";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function getInventorySummary() {
  const rawSnap = await getDocs(collection(db, "raw_materials"));
  const finishedSnap = await getDocs(collection(db, "finished_products"));
  
  const rawMaterials = rawSnap.docs.map(d => d.data());
  const finishedProducts = finishedSnap.docs.map(d => d.data());
  
  return {
    rawMaterials,
    finishedProducts,
    rawCount: rawSnap.size,
    finishedCount: finishedSnap.size
  };
}

export async function askInventoryAssistant(question: string, summary: any) {
  const prompt = `You are a helpful inventory assistant for Inventrax.
  Here is the current inventory summary:
  Raw Materials: ${JSON.stringify(summary.rawMaterials)}
  Finished Products: ${JSON.stringify(summary.finishedProducts)}
  
  Question: ${question}`;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
  });

  return response.text;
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
