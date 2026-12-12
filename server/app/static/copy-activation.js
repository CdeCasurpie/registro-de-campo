const activationCode = document.getElementById("activation-code");
const copyButton = document.getElementById("copy-activation-code");
const copyStatus = document.getElementById("activation-copy-status");

copyButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(activationCode.textContent.trim());
    copyStatus.textContent = "Código copiado.";
  } catch {
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(activationCode);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    copyStatus.textContent = "No se pudo copiar automáticamente. Puedes copiar el código de forma manual.";
  }
});
