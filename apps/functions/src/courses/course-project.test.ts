import { expect, it } from "vitest";
import { courseProjectId } from "./course-project";

it("resolves the same project for new participants when Admin SDK options omit the id", () => {
  expect(courseProjectId("demo-app", { GCLOUD_PROJECT: "demo-env" })).toBe("demo-app");
  expect(courseProjectId(undefined, { GCLOUD_PROJECT: "demo-env" })).toBe("demo-env");
  expect(courseProjectId(" ", { GOOGLE_CLOUD_PROJECT: "demo-alt" })).toBe("demo-alt");
  expect(() => courseProjectId(undefined, {})).toThrow(/project/i);
});
