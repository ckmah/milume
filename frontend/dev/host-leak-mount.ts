import widget from "@/widgets/landmarks/index";

import { loadFixtureModel } from "./mock-model";

/** Mount the landmarks widget. Importing it injects the widget stylesheet. */
export async function mountHostLeakWidget(el: HTMLElement) {
  const model = await loadFixtureModel();
  return widget.render({ model, el });
}
