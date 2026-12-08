export interface NavStepTextInput {
  maneuver: string;
  modifier: string | null;
  street: string | null;
}

function withStreet(verb: string, street: string | null): string {
  return street === null ? verb : `${verb} ${street}`;
}

function modifierText(modifier: string | null, street: string | null): string {
  switch (modifier) {
    case 'left':
    case 'sharp left':
      return withStreet('左轉', street);
    case 'right':
    case 'sharp right':
      return withStreet('右轉', street);
    case 'slight left':
      return withStreet('靠左', street);
    case 'slight right':
      return withStreet('靠右', street);
    case 'uturn':
      return '迴轉';
    case 'straight':
    default:
      return withStreet('直走', street);
  }
}

/**
 * Formats a walking-route maneuver into Traditional Chinese (`rules.md` §10).
 */
export function stepTextZh(step: NavStepTextInput, placeName: string | null): string {
  const street = step.street?.trim() || null;
  const place = placeName?.trim() || null;

  switch (step.maneuver) {
    case 'depart':
      return '出發';
    case 'arrive':
      return place === null ? '抵達' : `抵達 ${place}`;
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
      return '進入圓環';
    case 'exit roundabout':
    case 'exit rotary':
    default:
      return modifierText(step.modifier, street);
  }
}
