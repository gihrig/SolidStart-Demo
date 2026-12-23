import type { Locator } from "@playwright/test";

/** Delete the Comment in `row`, a list item of a Comment thread, and answer the
 *  delete question with "Delete" (#469). */
export async function deleteComment(row: Locator) {
	await row.getByRole("button", { name: "Delete Comment" }).click();
	await answerDelete(row);
}

/** Answer the open delete question of the Comment in `row` with "Delete". */
export async function answerDelete(row: Locator) {
	await row.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
}
