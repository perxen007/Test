// Quellen-Seite teilen: Teilen-Menü des Geräts, sonst Link kopieren
const b = document.getElementById('share'), url = location.origin + location.pathname;
b.onclick = async () => {
  if (navigator.share) { try { await navigator.share({ title: 'Quellen der App Kombüse', url }); } catch (e) { if (e.name !== 'AbortError') b.textContent = 'Teilen ging nicht'; } return; }
  try { await navigator.clipboard.writeText(url); b.textContent = '✓ Link kopiert'; } catch { b.textContent = 'Kopieren ging nicht'; }
};
