import { sharePointSchema } from '../src/shared/server/sharepoint/schema.ts';

const manifest = sharePointSchema.map((resource) => ({
  ...resource,
  majorVersions: 100,
  columns: resource.columns.map((column) => {
    const shape = column.kind === 'choice' ? {choice:{choices:column.choices,allowTextEntry:false,displayAs:'dropDownMenu'}}
      : column.kind === 'number' ? {number:{decimalPlaces:'none',displayAs:'number'}}
      : column.kind === 'boolean' ? {boolean:{}}
      : column.kind === 'instant' ? {dateTime:{format:'dateTime',displayAs:'standard'}}
      : {text:{allowMultipleLines:['note','json'].includes(column.kind),
        ...(['note','json'].includes(column.kind) ? {textType:'plain',appendChangesToExistingText:false} : {maxLength:255})}};
    return {
      kind: column.kind,
      name: column.name, displayName: column.displayName, required: column.required,
      indexed: column.indexed, enforceUniqueValues: column.unique, ...shape,
      ...(column.defaultValue === undefined ? {} : { defaultValue:{value:column.defaultValue} }),
    };
  }),
}));

process.stdout.write(JSON.stringify(manifest,null,2) + '\n');
