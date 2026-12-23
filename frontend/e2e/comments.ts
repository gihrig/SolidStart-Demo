import type { Locator } from "@playwright/test";

/** Delete the Comment in `row`, a list item of a Comment thread. */
export async function deleteComment(row: Locator) {
	await row.getByRole("button", { name: "Delete Comment" }).click();
}
