// Lectura de plantillas de CloudFormation con el paquete `yaml` (etiquetas !Ref, !Sub, etc.).
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const FUNCTIONS = ['Ref', 'Sub', 'GetAtt', 'If', 'Equals', 'Not', 'And', 'Or', 'Select', 'Split', 'Join', 'FindInMap', 'Base64', 'Cidr', 'ImportValue', 'GetAZs', 'Condition'];

export const CFN_TAGS = FUNCTIONS.flatMap((name) => {
  const key = name === 'Ref' || name === 'Condition' ? name : `Fn::${name}`;
  return [
    { tag: `!${name}`, resolve: (value) => ({ [key]: value }) },
    { tag: `!${name}`, collection: 'seq', resolve: (value) => ({ [key]: value.toJSON() }) },
    { tag: `!${name}`, collection: 'map', resolve: (value) => ({ [key]: value.toJSON() }) },
  ];
});

export function loadTemplate(path) {
  return parse(readFileSync(path, 'utf8'), { customTags: CFN_TAGS });
}
