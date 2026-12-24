// The current people, departments and roles for the pages that change access. While they are read again, the last
// good answer stays in view, so that names do not jump. Nothing may be sent before `ready`; a refusal takes it away.
import { useState } from "react";
import { usePeopleRead, type PeopleContext } from "../../../people";

export function usePeopleContext() {
  const read = usePeopleRead<PeopleContext>("/people/context");
  const [known, setKnown] = useState<PeopleContext>();
  if (read.denied) {
    if (known) setKnown(undefined);
  } else if (read.data && read.data !== known) setKnown(read.data);
  return {
    ready: read.ready,
    denied: !!read.denied,
    error: read.error,
    retry: read.retry,
    /** The answer of now. Empty while it is read. */
    data: read.data,
    /** To show only. */
    shown: read.denied ? undefined : (read.data ?? known),
  };
}
export type PeopleContextState = ReturnType<typeof usePeopleContext>;
