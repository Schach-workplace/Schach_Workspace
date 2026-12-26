// The only Modal of the app. Android opens the window of a Modal as soon as React begins to build it, before the page
// is final. When React throws that build away and starts again, the empty window stays, dark or invisible, until the
// memory is cleaned, and the page below cannot be used. An update from a layout effect is never thrown away, so the
// Modal is built only there.
import { useLayoutEffect, useState } from "react";
import { Modal, type ModalProps } from "react-native";

export function AppModal({ visible = true, ...modal }: ModalProps) {
  const [ready, setReady] = useState(false);
  // The second pass is the purpose here
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useLayoutEffect(() => setReady(visible), [visible]);
  return <Modal {...modal} visible={visible && ready} />;
}
