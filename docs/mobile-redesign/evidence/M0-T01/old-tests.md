# Old tests and what happens to them

Made from the imports of each test and the table "Old files" in PLAN.md. No test is dropped: a test file is deleted only in the commit where its cases pass in the new place.

204 test files: 106 stays, 86 replaced, 9 goes with its screen, 3 moves.

| Test file in `mobile/src/` | Plan | Details | Task |
|---|---|---|---|
| `AccountScreen.test.tsx` | replaced | its cases move to the test of `AccountScreen.tsx` | M11-T05 |
| `AiChatScreen.test.tsx` | replaced | its cases move to the test of `AskAIScreen.tsx` | M3-T05 |
| `AttentionInbox.test.tsx` | replaced | its cases move to the test of `InboxScreen.tsx` | M5-T02 |
| `AttentionRoutes.test.tsx` | stays | tests code that stays | M5-T05, M5-T06, M5-T07, M5-T10, M11-T26 |
| `CalendarExportScreen.test.tsx` | replaced | its cases move to the test of `CalendarFileSheet.tsx`, ` (Calendar page, planner of MEET)` | M4-T11, M9-T08 |
| `CallBreakouts.test.tsx` | replaced | its cases move to the test of `SmallGroupsSheet.tsx` | M9-T13 |
| `CallCaptions.test.tsx` | replaced | its cases move to the test of `CaptionBand.tsx` | M8-T14, M8-T17 |
| `CallModerationBar.test.tsx` | replaced | its cases move to the test of `useMeetingNotices.ts` | M9-T10 |
| `CallRecordings.test.tsx` | replaced | its cases move to the test of `RecordingsList.tsx` | M8-T14 |
| `Calls.test.tsx` | replaced | its cases move to the test of `CallScreen.tsx` | M7-T21, M8-T01, M8-T02, M8-T03, M8-T17 |
| `CaptureControl.test.tsx` | replaced | its cases move to the test of `UploadProgress.tsx` | M12-T01 |
| `ChangePassword.test.tsx` | replaced | its cases move to the test of `NewPasswordForm.tsx` | M12-T01 |
| `ChatCallHistory.test.tsx` | replaced | its cases move to the test of `CallLine.tsx` | M7-T21 |
| `ChatControls.test.tsx` | replaced | its cases move to the test of `MoreActionsSheet.tsx` | M7-T21 |
| `ChatControlsShare.test.tsx` | replaced | its cases move to the test of `MoreActionsSheet.tsx` | M7-T21 |
| `CompanySettingsScreen.test.tsx` | replaced | its cases move to the test of `CompanySettingsScreen.tsx` | M11-T08 |
| `ConnectList.test.tsx` | replaced | its cases move to the test of `ChatListScreen.tsx` | M7-T21 |
| `ConnectPolicySheet.test.tsx` | replaced | its cases move to the test of `ChatRulesScreen.tsx` | M11-T18 |
| `ConnectPresentation.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M12-T01 |
| `ConnectUIContrast.test.ts` | moves | the rules move with the logic to the new hook or helper | M12-T01 |
| `ConversationRoute.test.tsx` | stays | tests code that stays | M7-T06 |
| `DeadlinePicker.test.tsx` | replaced | its cases move to the test of `DateChoice.tsx` | M12-T01 |
| `ExecutionControls.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M5-T02 |
| `ExpenseDecision.test.tsx` | replaced | its cases move to the test of `ExpenseScreen.tsx` | M5-T06 |
| `ExpoGoStartup.test.tsx` | stays | tests code that stays | M2-T08, M2-T10, M8-T17 |
| `ExternalGuests.test.tsx` | replaced | its cases move to the test of `ChatGuestsScreen.tsx` | M7-T21 |
| `FeedbackBanner.test.tsx` | replaced | its cases move to the test of `Message.tsx` | M2-T03 |
| `FinanceAssistanceScreen.test.tsx` | replaced | its cases move to the test of `FinanceHelperScreen.tsx` | M5-T10 |
| `FinanceDraftForm.test.tsx` | replaced | its cases move to the test of `NewExpenseScreen.tsx` | M5-T07 |
| `FinanceFileParity.test.tsx` | replaced | its cases move to the test of `WorkspaceProvider.tsx`, `ExportExpensesSheet.tsx`, `BankMatchingScreen.tsx` | M5-T09, M5-T11 |
| `FinanceIntakeOutcome.test.tsx` | replaced | its cases move to the test of `ReceiptReaderScreen.tsx` | M5-T11 |
| `FinanceNativeText.test.ts` | stays | tests code that stays | - |
| `FinanceScreen.test.tsx` | replaced | its cases move to the test of `FinanceScreen.tsx` | M5-T07 |
| `FinanceStatementRecovery.test.tsx` | replaced | its cases move to the test of `BankStatementScreen.tsx` | M5-T11 |
| `GlobalAccountOffboarding.test.tsx` | replaced | its cases move to the test of `CloseAccountPart.tsx` | M11-T18 |
| `GluestackUI.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M12-T01 |
| `GoalEvidenceRecovery.test.tsx` | replaced | its cases move to the test of `UpdateResultSheet.tsx` | M6-T03 |
| `GrowthScreen.test.tsx` | replaced | its cases move to the test of `DevelopmentScreen.tsx` | M11-T30 |
| `HistoricalReports.test.tsx` | replaced | its cases move to the test of `ReportCopyScreen.tsx` | M5-T02, M6-T06 |
| `IncomingCall.test.tsx` | replaced | its cases move to the test of `IncomingCallHost.tsx` | M8-T09 |
| `Intake.test.tsx` | replaced | its cases move to the test of `RequestFromChatScreen.tsx` | M11-T26 |
| `IntelligenceLifetime.test.tsx` | replaced | its cases move to the test of `WorkspaceProvider.tsx`, `LocalHelpSheet.tsx`, `ReportsScreen.tsx` | M3-T07, M6-T06 |
| `IntelligenceScreen.test.tsx` | replaced | its cases move to the test of `LocalHelpSheet.tsx` | M3-T07, M5-T02 |
| `IntelligenceWorkspace.test.tsx` | replaced | its cases move to the test of `WorkspaceProvider.tsx`, `LocalHelpSheet.tsx` | M3-T06, M3-T07, M5-T02 |
| `Invitations.test.tsx` | replaced | its cases move to the test of `InvitePersonScreen.tsx` | M11-T18 |
| `KeyboardFrame.test.tsx` | replaced | its cases move to the test of `Screen.tsx` | M12-T01 |
| `KnowledgeScreen.test.tsx` | replaced | its cases move to the test of `KnowledgeListScreen.tsx` | M11-T29 |
| `KnowledgeTabs.test.tsx` | replaced | its cases move to the test of `ChatBoardsScreen.tsx` | M7-T02 |
| `LastSeenSettings.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M12-T01 |
| `LinkedWork.test.tsx` | replaced | its cases move to the test of `ChatWorkScreen.tsx` | M7-T21 |
| `Login.test.tsx` | stays | tests code that stays | M2-T09, M2-T11, M2-T12 |
| `LoginFrame.test.tsx` | replaced | its cases move to the test of `SignInScreen.tsx` | M2-T12 |
| `Media.test.tsx` | replaced | its cases move to the test of `PreviewScreen.tsx` | M6-T06 |
| `MeetingCallTools.test.tsx` | replaced | its cases move to the test of `MeetingToolsSheet.tsx` | M9-T12 |
| `MeetingGuestsSheet.test.tsx` | replaced | its cases move to the test of `HostLinkSheet.tsx` | M9-T04 |
| `MeetingLiveSheet.test.tsx` | replaced | its cases move to the test of `MeetingChatScreen.tsx` | M9-T12, M9-T13 |
| `MeetingLobbySheet.test.tsx` | replaced | its cases move to the test of `MeetingPeopleSheet.tsx` | M9-T03, M9-T12 |
| `MeetingModerationSheet.test.tsx` | replaced | its cases move to the test of `MeetingPeopleSheet.tsx` | M9-T12 |
| `MeetingPrejoinSheet.test.tsx` | replaced | its cases move to the test of `JoinMeetingScreen.tsx` | M8-T17, M9-T09 |
| `MeetingRecap.test.tsx` | replaced | its cases move to the test of `MeetingRecapScreen.tsx` | M7-T21, M9-T15 |
| `MeetingRoute.test.tsx` | stays | tests code that stays | M9-T05 |
| `MeetingsSection.test.tsx` | replaced | its cases move to the test of `MeetingDetailScreen.tsx` | M8-T17, M9-T03, M9-T04, M9-T08 |
| `MessageInteractions.test.tsx` | replaced | its cases move to the test of `ReactionRow.tsx` | M7-T21 |
| `MobileUI.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M12-T01 |
| `ModuleNavigation.test.tsx` | stays | tests code that stays | M11-T01, M11-T18 |
| `NativeComposer.test.tsx` | replaced | its cases move to the test of `Composer.tsx` | M7-T21 |
| `NativeComposerOffline.test.tsx` | replaced | its cases move to the test of `Composer.tsx` | M7-T21 |
| `NativeConversation.test.tsx` | replaced | its cases move to the test of `ConversationScreen.tsx` | M7-T21 |
| `NativeMeetingInvitationCard.test.tsx` | replaced | its cases move to the test of `MeetingInviteCard.tsx` | M9-T05 |
| `NativeRichComposer.test.tsx` | replaced | its cases move to the test of `Composer.tsx` | M7-T21 |
| `NativeScheduleForward.test.tsx` | replaced | its cases move to the test of `ForwardScreen.tsx` | M7-T21 |
| `OverviewWorkload.test.tsx` | replaced | its cases move to the test of `WorkloadScreen.tsx`, `OverviewScreen.tsx` | M3-T03, M11-T27 |
| `PeopleBulkImport.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M11-T18 |
| `PeopleFlows.test.tsx` | replaced | its cases move to the test of `PersonAccessScreen.tsx`, `AccessReviewScreen.tsx`, `DepartmentsScreen.tsx` | M11-T18 |
| `Pickers.test.tsx` | replaced | its cases move to the test of `PersonPicker.tsx`, `DateChoice.tsx` | M12-T01 |
| `PlanningGoals.test.tsx` | replaced | its cases move to the test of `PlanningWeekScreen.tsx`, `GoalScreen.tsx`, `UpdateResultSheet.tsx` | M5-T02, M6-T01, M6-T03, M6-T04 |
| `PlanningNativeText.test.ts` | stays | tests code that stays | - |
| `ProjectRoute.test.tsx` | stays | tests code that stays | M11-T22 |
| `PublicationSheet.test.tsx` | replaced | its cases move to the test of `MessageToWorkScreen.tsx` | M7-T21 |
| `ReportControls.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M12-T01 |
| `ReportQuestionsPanel.test.tsx` | replaced | its cases move to the test of `ReportsScreen.tsx` | M6-T06, M6-T07 |
| `ReportRoute.test.tsx` | stays | tests code that stays | M6-T05, M6-T06 |
| `ReportScreen.test.tsx` | replaced | its cases move to the test of `ReportsScreen.tsx` | M6-T06 |
| `RetentionNotice.test.tsx` | replaced | its cases move to the test of `KeptFor.tsx` | M7-T21 |
| `ReviewedFileExport.test.tsx` | replaced | its cases move to the test of `ShareCheckSheet.tsx` | M12-T01 |
| `RoomAutomations.test.tsx` | replaced | its cases move to the test of `ChatAutomationsScreen.tsx` | M7-T21 |
| `RoomMembership.test.tsx` | replaced | its cases move to the test of `ChatAccessScreen.tsx` | M7-T21 |
| `SavedReports.test.tsx` | replaced | its cases move to the test of `SavedReportsScreen.tsx` | M6-T08 |
| `Structured.test.tsx` | replaced | its cases move to the test of `ChatRequestsScreen.tsx` | M7-T21 |
| `TabLayout.test.tsx` | stays | tests code that stays | M2-T02 |
| `TaskCollaborationPanel.test.tsx` | replaced | its cases move to the test of `TaskActivityScreen.tsx` | M4-T09 |
| `TaskConversion.test.tsx` | replaced | its cases move to the test of `MessageToWorkScreen.tsx` | M7-T21 |
| `TaskCsv.test.tsx` | replaced | its cases move to the test of `TaskToolsSheet.tsx` | M4-T10 |
| `TaskRoute.test.tsx` | stays | tests code that stays | M4-T09 |
| `ThreadSheets.test.tsx` | replaced | its cases move to the test of `ThreadListScreen.tsx` | M7-T21 |
| `VoiceRoomManager.test.tsx` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M8-T17 |
| `WebinarManager.test.tsx` | replaced | its cases move to the test of `WebinarScreen.tsx` | M9-T16 |
| `WorkRequestsScreen.test.tsx` | replaced | its cases move to the test of `RequestsScreen.tsx` | M11-T25 |
| `WorkScreen.test.tsx` | replaced | its cases move to the test of `TaskListScreen.tsx` | M4-T03, M4-T04 |
| `Workspace.test.tsx` | replaced | its cases move to the test of `WorkspaceProvider.tsx` | M12-T01 |
| `WorkspaceFrame.test.tsx` | replaced | its cases move to the test of `PageFrame.tsx` | M3-T04 |
| `WorkspacePush.test.tsx` | replaced | its cases move to the test of `WorkspaceProvider.tsx` | M10-T03 |
| `WorkspaceRevocation.test.tsx` | replaced | its cases move to the test of `WorkspaceProvider.tsx` | M2-T05 |
| `attribution.test.ts` | stays | tests code that stays | - |
| `automation.test.ts` | stays | tests code that stays | - |
| `boards.test.ts` | stays | tests code that stays | - |
| `breakouts.test.ts` | stays | tests code that stays | - |
| `calendarExport.test.ts` | stays | tests code that stays | - |
| `callAudio.test.tsx` | stays | tests code that stays | M7-T21, M8-T17 |
| `callCaptions.test.ts` | stays | tests code that stays | - |
| `callLifecycle.test.ts` | stays | tests code that stays | - |
| `callMedia.test.ts` | stays | tests code that stays | - |
| `callPermissions.test.ts` | stays | tests code that stays | - |
| `callPrejoin.test.ts` | stays | tests code that stays | - |
| `callReconnect.test.ts` | stays | tests code that stays | - |
| `callRecording.test.ts` | stays | tests code that stays | - |
| `calls/devices/NativeDevices.test.tsx` | replaced | its cases move to the test of `SoundSheet.tsx`, `useScreenShare.ts`, `GroupStage.tsx` | M8-T17 |
| `calls/devices/callDevices.test.ts` | stays | tests code that stays | - |
| `calls/devices/screenSharePlugin.test.ts` | stays | tests code that stays | - |
| `calls/stage/NativeStage.test.tsx` | replaced | its cases move to the test of `GroupStage.tsx`, `CallMini.tsx` | M8-T17 |
| `calls/stage/meetingStage.test.ts` | stays | tests code that stays | - |
| `callsNative/IosCallKitHost.test.ts` | stays | tests code that stays | M8-T17 |
| `callsNative/IosCallKitRoomBridge.test.ts` | stays | tests code that stays | - |
| `callsNative/NativeCallHost.test.tsx` | stays | tests code that stays | M8-T17 |
| `callsNative/NativeCallSession.test.tsx` | stays | tests code that stays | M12-T01 |
| `callsNative/activeCall.test.ts` | stays | tests code that stays | M10-T08 |
| `callsNative/controller.test.ts` | stays | tests code that stays | M10-T07 |
| `callsNative/headless.test.ts` | stays | tests code that stays | M10-T08, M10-T09 |
| `callsNative/inApp.test.ts` | stays | tests code that stays | - |
| `callsNative/iosCallKitCoordinator.test.ts` | stays | tests code that stays | M10-T10 |
| `callsNative/iosCallKitPolicy.test.ts` | stays | tests code that stays | M10-T10 |
| `callsNative/nativeCallMirror.test.ts` | stays | tests code that stays | - |
| `callsNative/plugin.test.ts` | stays | tests code that stays | M10-T06, M10-T07, M10-T09 |
| `callsNative/pushResume.test.ts` | stays | tests code that stays | - |
| `callsNative/withCallKitPlugin.test.ts` | stays | tests code that stays | - |
| `capture.test.ts` | stays | tests code that stays | - |
| `captureAdapter.test.ts` | stays | tests code that stays | - |
| `client.test.ts` | stays | tests code that stays | M2-T04, M2-T05 |
| `clientInfo.test.ts` | stays | tests code that stays | - |
| `confirmAction.test.ts` | moves | the rules move with the logic to the new hook or helper | M12-T01 |
| `conversationDrafts.test.ts` | stays | tests code that stays | - |
| `conversationReplay.test.ts` | stays | tests code that stays | - |
| `conversationSync.test.ts` | stays | tests code that stays | - |
| `deadlineAgenda.test.ts` | stays | tests code that stays | - |
| `deadlinePickerModel.test.ts` | goes with its screen | only after its cases are in the new tests or the old part has no user any more | M12-T01 |
| `design/theme.test.ts` | moves | the rules move with the logic to the new hook or helper | M12-T02 |
| `executionConflict.test.tsx` | stays | tests code that stays | M12-T01 |
| `expenseCsv.test.ts` | stays | tests code that stays | - |
| `exportSelection.test.ts` | stays | tests code that stays | - |
| `externalChannels.test.ts` | stays | tests code that stays | - |
| `financeCapture.test.ts` | stays | tests code that stays | - |
| `financeChooserLifecycle.test.ts` | stays | tests code that stays | - |
| `home/TodayScreen.test.tsx` | stays | tests code that stays | M3-T01, M3-T02 |
| `home/dailyWorkModel.test.ts` | stays | tests code that stays | M3-T02 |
| `huddle.test.tsx` | stays | tests code that stays | - |
| `huddles.test.ts` | stays | tests code that stays | - |
| `meetingGuests.test.ts` | stays | tests code that stays | - |
| `meetingLive.test.ts` | stays | tests code that stays | - |
| `meetingLobby.test.ts` | stays | tests code that stays | - |
| `meetingModeration.test.ts` | stays | tests code that stays | - |
| `meetingRecap.test.ts` | stays | tests code that stays | - |
| `meetings.test.ts` | stays | tests code that stays | - |
| `membership.test.ts` | stays | tests code that stays | - |
| `notificationAttention.test.ts` | stays | tests code that stays | - |
| `notificationRouting.test.ts` | stays | tests code that stays | M10-T03 |
| `notificationTarget.test.ts` | stays | tests code that stays | M10-T03 |
| `notifications.test.tsx` | stays | tests code that stays | M10-T05 |
| `offline.test.ts` | stays | tests code that stays | - |
| `offlineQueue.test.tsx` | stays | tests code that stays | - |
| `offlineVault.test.ts` | stays | tests code that stays | - |
| `overviewModel.test.ts` | stays | tests code that stays | - |
| `pagination.test.ts` | stays | tests code that stays | - |
| `policy.test.ts` | stays | tests code that stays | - |
| `presence.test.ts` | stays | tests code that stays | - |
| `presence.ui.test.tsx` | replaced | its cases move to the test of `useActivity.ts` | M7-T21 |
| `publication.test.ts` | stays | tests code that stays | - |
| `readScopes.test.ts` | stays | tests code that stays | - |
| `readerSelection.test.ts` | stays | tests code that stays | - |
| `realtime.test.ts` | stays | tests code that stays | - |
| `realtimeLease.test.ts` | stays | tests code that stays | - |
| `receipts.test.ts` | stays | tests code that stays | - |
| `reportClient.test.ts` | stays | tests code that stays | - |
| `reportPrinter.android.test.ts` | stays | tests code that stays | - |
| `resumableUpload.test.ts` | stays | tests code that stays | - |
| `richComposer.test.ts` | stays | tests code that stays | - |
| `richText.test.tsx` | replaced | its cases move to the test of `MessageText.tsx` | M7-T21 |
| `scheduling.test.ts` | stays | tests code that stays | - |
| `scope.test.ts` | stays | tests code that stays | M2-T05 |
| `search.test.ts` | stays | tests code that stays | - |
| `searchClient.test.ts` | stays | tests code that stays | - |
| `sessionAccess.test.ts` | stays | tests code that stays | - |
| `spaces.test.ts` | stays | tests code that stays | - |
| `stage.test.ts` | stays | tests code that stays | - |
| `stagingConfig.test.ts` | stays | tests code that stays | - |
| `storeConfig.test.ts` | stays | tests code that stays | - |
| `tabBadges.test.ts` | stays | tests code that stays | - |
| `taskCreateModel.test.ts` | stays | tests code that stays | M4-T01 |
| `taskCsvModel.test.ts` | stays | tests code that stays | - |
| `threads.test.ts` | stays | tests code that stays | - |
| `uploadResume.test.ts` | stays | tests code that stays | - |
| `workDates.test.ts` | stays | tests code that stays | - |
| `workFocus.test.ts` | stays | tests code that stays | - |
| `workLinks.test.ts` | stays | tests code that stays | - |
| `workspaceLink.test.ts` | stays | tests code that stays | - |
