type Readable = Pick<Blob, "arrayBuffer" | "type">;

// Like the browsers: only these signs would end the name too early. All other letters stay as they are (UTF-8)
const quoted = (name: string) => name.replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/"/g, "%22");

/**
 * One file as the body of an upload. FormData of Expo cannot do this: for a file of the phone it ignores the given name
 * and sends the name of our private copy, and it writes a space in a name as %20.
 */
export async function multipartFile(file: Readable, name: string, boundary: string) {
  const content = new Uint8Array(await file.arrayBuffer());
  const text = new TextEncoder();
  const head = text.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quoted(name)}"\r\n` +
      `Content-Type: ${file.type || "application/octet-stream"}\r\n\r\n`,
  );
  const end = text.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + content.length + end.length);
  body.set(head);
  body.set(content, head.length);
  body.set(end, head.length + content.length);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}
