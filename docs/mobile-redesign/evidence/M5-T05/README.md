# M5-T05: pictures of the states

- Shown: an expense to decide, both sheets, all three messages, approving without internet, the receipt as photo and PDF, over budget.
- 390 points wide: Expense, ConfirmApprove, ConfirmReject, MsgApproveFail, MsgApproved, MsgRejected, NetApprove, Receipt, Receipt-pdf, Expense-over, Approve-over.
- 360 points wide with 200 percent text (`-large`): Expense, ConfirmApprove, ConfirmReject, NetApprove, Expense-over, Approve-over.
- More facts than in the design stay (date, budget, purpose).
- The receipt row is 5 points higher than in the design: shared ListRow.
- In the `-large` pictures the big amounts still break or leave their box: the browser does not know maxFontSizeMultiplier. On the phone they grow only as far as there is room.
- Left for the phone test: zoom of the receipt with two fingers, big amounts with 200 percent text.
