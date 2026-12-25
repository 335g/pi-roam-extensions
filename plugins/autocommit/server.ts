// The autocommit plugin on the server: the settings kind registered with the things layer, one value per settings
// thing (`thingValue`), written by the kind's `making` from its input and by `set` in the value's transaction, and
// retired with its thing by the base. Pi seeds one (auto-commit off); a nearer one overrides it.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULT_SETTINGS, SettingsKind, SettingsValues } from "./contract.ts";
import { autocommitPlugin } from "./plugin.ts";

/** Each settings thing's values: the defaults until written. Not `settings`: that name is the kind's own. */
const Settings = autocommitPlugin.thingValue(SettingsKind, "values", {
	version: 1,
	schema: SettingsValues,
	empty: DEFAULT_SETTINGS,
});

export default defineFacet((host) => {
	thingServer(host, SettingsKind, {
		values: [Settings],
		implement: ({ thing, self }) => {
			const value = Settings.at(self, thing);
			return {
				enable: () => self.derive([value.value], ([settings]) => settings.enable),
				model: () => self.derive([value.value], ([settings]) => settings.model),
				lang: () => self.derive([value.value], ([settings]) => settings.lang),
				scope: () => self.derive([value.value], ([settings]) => settings.scope),
				mergeSimilarPrevious: () => self.derive([value.value], ([settings]) => settings.mergeSimilarPrevious),
				set: async (change, ctx) => {
					await value.update(
						(current) => ({
							enable: change.enable ?? current.enable,
							model: change.model ?? current.model,
							lang: change.lang ?? current.lang,
							scope: change.scope ?? current.scope,
							mergeSimilarPrevious: change.mergeSimilarPrevious ?? current.mergeSimilarPrevious,
						}),
						ctx,
					);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Settings.start(
				thing,
				{
					enable: input.enable ?? DEFAULT_SETTINGS.enable,
					model: input.model ?? DEFAULT_SETTINGS.model,
					lang: input.lang ?? DEFAULT_SETTINGS.lang,
					scope: input.scope ?? DEFAULT_SETTINGS.scope,
					mergeSimilarPrevious: input.mergeSimilarPrevious ?? DEFAULT_SETTINGS.mergeSimilarPrevious,
				},
				ctx,
			);
		},
	});
});
