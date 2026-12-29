export const safeNumber = (a: number, d: number = 6): number => {
  const num = Number(a);
  if (!Number.isFinite(num)) {
    return 0;
  }
  const decimals = Number.isInteger(d) && d >= 0 && d <= 20 ? d : 6;
  return parseFloat(num.toFixed(decimals));
};
