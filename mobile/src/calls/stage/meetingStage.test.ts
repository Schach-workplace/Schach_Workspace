import { expect, it } from "vitest";
import * as layout from "../../../../shared/communication/callLayout";
import * as speakers from "../../../../shared/communication/callSpeakers";
import * as video from "../../../../shared/communication/callVideo";
import * as stage from "../../../../shared/communication/callStage";
import { registerMeetingStageCases } from "../../../../shared/communication/meetingStage.cases";

registerMeetingStageCases(it, expect, { layout, speakers, video, stage });
