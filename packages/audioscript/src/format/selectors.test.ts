import { describe, expect, it } from 'vitest';
import { findSelector, findSelectorValue, PMB8876_SELECTORS, toIdentifier } from '#src/format/selectors.js';

describe('selectors', () => {
	it('makes identifiers of firmware names', () => {
		expect(toIdentifier('Record BT')).toBe('Record_BT');
		expect(toIdentifier('3DAudio')).toBe('_3DAudio');
		expect(toIdentifier('Spk+BT')).toBe('Spk_BT');
	});

	it('finds selectors and values by firmware name and by identifier', () => {
		const audio = findSelector(PMB8876_SELECTORS, '3DAudio');
		expect(audio).toBe(findSelector(PMB8876_SELECTORS, '_3DAudio'));
		const action = PMB8876_SELECTORS[2];
		expect(findSelector(PMB8876_SELECTORS, 'Action')).toBe(2);
		expect(findSelectorValue(action, 'Record BT')).toBe(8);
		expect(findSelectorValue(action, 'Record_BT')).toBe(8);
		expect(findSelector(PMB8876_SELECTORS, 'Bogus')).toBeUndefined();
	});
});
