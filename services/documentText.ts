// Extracts plain text from an uploaded job-description file in the browser,
// so the server can send it to any model as text (no vision/PDF support needed).

const MAX_CHARS = 120_000; // mirrors the server-side cap in generate-kpis (job descriptions)

export const extractPdfText = async (file: File, maxChars = MAX_CHARS): Promise<string> => {
    const pdfjs = await import('pdfjs-dist');
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages: string[] = [];
    let total = 0;
    try {
        for (let i = 1; i <= doc.numPages && total < maxChars; i++) {
            const page = await doc.getPage(i);
            const content = await page.getTextContent();
            let text = '';
            for (const item of content.items as any[]) {
                if (typeof item.str !== 'string') continue;
                text += item.str + (item.hasEOL ? '\n' : ' ');
            }
            text = text.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
            pages.push(text);
            total += text.length;
        }
    } finally {
        await doc.destroy();
    }
    return pages.join('\n\n').slice(0, maxChars).trim();
};

export const extractDocumentText = async (file: File, maxChars = MAX_CHARS): Promise<string> => {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const text = isPdf ? await extractPdfText(file, maxChars) : await file.text();
    return text.slice(0, maxChars).trim();
};
