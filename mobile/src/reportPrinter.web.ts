// Expo Print on web prints the whole app, including other mounted screens.
// Keep the print document isolated from the surrounding navigator.
export async function printPage(html: string, current: () => boolean) {
  const frame = document.createElement("iframe");
  frame.title = "Workspace print preview";
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = () => reject(new Error("Could not load the print page."));
      frame.srcdoc = html;
      document.body.appendChild(frame);
    });
    if (!current()) return;
    if (!frame.contentWindow) throw Error("Printer unavailable.");
    frame.contentWindow.print();
  } finally {
    frame.remove();
  }
}
