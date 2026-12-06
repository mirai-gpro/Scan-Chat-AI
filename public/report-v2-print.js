// New V2 report uses the existing Report page action (?print=1&autoprint=1).
// No patient data or API calls; browser-native Save as PDF/Print remains possible.
if (new URL(window.location.href).searchParams.get('autoprint') === '1') {
  window.addEventListener('load', () => window.print(), {once: true});
}
