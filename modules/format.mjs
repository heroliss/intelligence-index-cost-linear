// Preserve tiny unit prices, including one-token scenarios. Never round a
// positive price to a displayed zero or confuse nearby ticks at deep zoom.
export function money(value, minimumFractionDigits = 0) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const digits = abs && abs < 0.1 ? Math.max(3, 2 - Math.floor(Math.log10(abs))) : 3;
  if (digits > 10) return '$' + value.toExponential(2);
  return '$' + value.toLocaleString('en-US', {minimumFractionDigits, maximumFractionDigits:digits});
}

export function axisPrice(value, span) {
  const digits = Math.max(0, 2 - Math.floor(Math.log10(span || 1)));
  if (digits > 10 && value) return '$' + Number(value.toPrecision(8)).toExponential();
  return '$' + value.toLocaleString('en-US', {maximumFractionDigits:Math.min(14, digits)});
}
