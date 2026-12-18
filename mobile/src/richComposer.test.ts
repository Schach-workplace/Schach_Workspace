import { expect, it } from "vitest";
import * as richText from "../../shared/communication/richText";
import * as emoji from "../../shared/communication/emoji";
import * as messageLink from "../../shared/communication/messageLink";
import * as capabilities from "../../shared/communication/messageCapabilities";
import { registerRichComposerCases } from "../../shared/communication/richComposer.cases";

// T021.04: the same composer helper cases as the web app.
registerRichComposerCases(it, expect, { richText, emoji, messageLink, capabilities });
