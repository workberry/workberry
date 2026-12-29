/** The bytes of a file as base64, the way the API takes them. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error(`“${file.name}” could not be read from this computer`));
    reader.readAsDataURL(file);
  });
}
