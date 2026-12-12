export const CURRENCIES = ['NGN', 'USD'];

// Amounts are stored in minor units (kobo / cents).
export function formatMoney(minor, currency) {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(minor / 100);
}
