import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../backend/firebase/firebase';

/**
 * Generates a unique order ID (e.g. VBM202612011234) verified against Firestore orders collection.
 */
export async function generateUniqueOrderId(): Promise<string> {
  const prefix = 'VBM';
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}${mm}${dd}`;

  let isUnique = false;
  let attempts = 0;
  let orderId = '';

  while (!isUnique && attempts < 100) {
    attempts++;
    const randomDigits = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
    orderId = `${prefix}${dateStr}${randomDigits}`;

    const docRef = doc(db, 'orders', orderId);
    const docSnap = await getDoc(docRef);
    if (!docSnap.exists()) {
      isUnique = true;
    }
  }

  if (!isUnique) {
    throw new Error('Failed to generate a unique Order ID. Please try again.');
  }

  return orderId;
}
