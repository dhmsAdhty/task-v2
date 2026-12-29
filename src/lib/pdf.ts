// Client-side PDF generation powered by html2pdf.js
// Note: PDF sheets use explicit inline hex colors to avoid html2canvas oklch() parsing issues.

export async function exportElementToPdf(element: HTMLElement, fileName: string): Promise<void> {
  // Ensure every image inside the report sheet finishes decoding before capture
  const images = Array.from(element.querySelectorAll('img'));
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const timer = window.setTimeout(() => resolve(), 4000);
          img.addEventListener(
            'load',
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
          img.addEventListener(
            'error',
            () => {
              window.clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
        })
    )
  );

  // Allow layout to settle cleanly
  await new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r)));

  const mod = await import('html2pdf.js');
  const html2pdf = mod.default || mod;

  // Clone element into a clean iframe/offscreen wrapper devoid of Tailwind oklch vars
  await html2pdf()
    .set({
      margin: [8, 8, 10, 8],
      filename: fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`,
      image: { type: 'jpeg', quality: 0.94 },
      html2canvas: {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        logging: false,
        backgroundColor: '#ffffff',
        windowWidth: 780,
      },
      jsPDF: {
        unit: 'mm',
        format: 'a4',
        orientation: 'portrait',
      },
      pagebreak: {
        mode: ['css', 'legacy'],
        avoid: ['.pdf-break-inside-avoid', 'tr'],
      },
    } as Record<string, unknown>)
    .from(element)
    .save();
}
