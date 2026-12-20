import { fetchModels } from "../models";
import * as S from "../state";

/** Shows what a setup changed, in the model picker and in the settings. */
export function refreshProviderViews(): void {
	void fetchModels();
	S.refreshProvidersPage?.();
}
