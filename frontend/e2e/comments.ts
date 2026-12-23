import type { Locator } from "@playwright/test";

/**
 * Delete the Comment in `row`, a list item of a Comment thread. It presses Enter
 * and does not click (#212): the newest Comment comes first, so a Comment that
 * another test adds between the press and the release of the mouse moves the
 * row. The button then gets no click, and the delete never starts.
 */
export async function deleteComment(row: Locator) {
	await row.getByRole("button", { name: "Delete Comment" }).press("Enter");
}
