export function hasModalInAX(axText) {
  if (typeof axText !== 'string') return false;
  return /\b(dialog|alert dialog|AXDialog|AXSheet)\b/i.test(axText)
    || /roleDescription="?(?:web )?dialog"?/i.test(axText)
    || /\bsheet\b/i.test(axText);
}
