/**
 * Generates the next SKU based on the last SKU used.
 * If the last SKU ends in a number, it increments that number.
 * Otherwise, it uses a prefix based on the name and a sequence number.
 */
export function generateNextSku(name: string, lastSku?: string, sequence: number = 1): string {
  if (lastSku) {
    // Try to find a numeric part at the end of the SKU
    const match = lastSku.match(/^(.*?)(\d+)$/);
    if (match) {
      const prefix = match[1];
      const numberStr = match[2];
      const nextNumber = parseInt(numberStr, 10) + 1;
      // Pad with the same number of zeros as the original
      const paddedNumber = String(nextNumber).padStart(numberStr.length, '0');
      return `${prefix}${paddedNumber}`;
    }
  }

  // Fallback to default prefix-sequence pattern
  const prefix = name.substring(0, 3).toUpperCase();
  return `${prefix}-${String(sequence).padStart(3, '0')}`;
}
