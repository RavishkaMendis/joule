// ═══════════════════════════════════════════════════════════════════════
// HAND-AUTHORED → OPENAI STRICT SCHEMA CONVERTER TESTS
//
// Covers the two OpenAI strict-mode rules that don't exist in the
// OpenAPI-subset dialect (every object needs `additionalProperties:
// false`; every property must be listed in `required`, with optionality
// expressed as a nullable type union instead), against the app's real
// FOOD_RESPONSE_SCHEMA plus synthetic nested-object/array/optional-field
// fixtures.
// ═══════════════════════════════════════════════════════════════════════

import { convertToOpenAiStrictSchema, type JsonSchemaNode } from '../schemaConverter';
import { FOOD_RESPONSE_SCHEMA, isStructuredFoodResponse } from '../schema';
import { NUTRIENT_IDS } from '../../nutrients';

/** Recursively asserts every object node in a converted schema is OpenAI-strict-legal. */
function assertStrict(node: JsonSchemaNode, path = '$') {
  if (node.type === 'object') {
    expect(node.additionalProperties).toBe(false);
    const properties = (node.properties as Record<string, JsonSchemaNode>) ?? {};
    const required = (node.required as string[]) ?? [];
    for (const key of Object.keys(properties)) {
      expect(required).toContain(key);
    }
    for (const [key, propSchema] of Object.entries(properties)) {
      assertStrict(propSchema, `${path}.${key}`);
    }
  }
  if (node.type === 'array' && node.items && typeof node.items === 'object') {
    assertStrict(node.items as JsonSchemaNode, `${path}[]`);
  }
}

describe('convertToOpenAiStrictSchema — the real app schema', () => {
  it('converts FOOD_RESPONSE_SCHEMA into a fully strict OpenAI schema', () => {
    const converted = convertToOpenAiStrictSchema(FOOD_RESPONSE_SCHEMA as unknown as JsonSchemaNode);
    assertStrict(converted);
  });

  it('preserves the nested array-of-objects shape (items.items)', () => {
    const converted = convertToOpenAiStrictSchema(FOOD_RESPONSE_SCHEMA as unknown as JsonSchemaNode);
    const itemsArray = (converted.properties as Record<string, JsonSchemaNode>).items;
    expect(itemsArray.type).toBe('array');
    const itemSchema = itemsArray.items as JsonSchemaNode;
    expect(itemSchema.type).toBe('object');
    expect(itemSchema.additionalProperties).toBe(false);
    expect(Object.keys(itemSchema.properties as object).sort()).toEqual(
      expect.arrayContaining(['name', 'grams', 'kcal_per_100g', 'energy_unit_detected', 'confidence'])
    );
  });

  it('preserves enum values on a required string field (confidence)', () => {
    const converted = convertToOpenAiStrictSchema(FOOD_RESPONSE_SCHEMA as unknown as JsonSchemaNode);
    const itemSchema = ((converted.properties as Record<string, JsonSchemaNode>).items.items) as JsonSchemaNode;
    const confidence = (itemSchema.properties as Record<string, JsonSchemaNode>).confidence;
    expect(confidence.type).toBe('string');
    expect(confidence.enum).toEqual(['exact', 'high', 'medium', 'low']);
  });

  it('every top-level required field from the authored schema survives into the converted required array', () => {
    const converted = convertToOpenAiStrictSchema(FOOD_RESPONSE_SCHEMA as unknown as JsonSchemaNode);
    expect(converted.required).toEqual(['items']);
  });
});

describe('convertToOpenAiStrictSchema — nested objects and arrays', () => {
  it('adds additionalProperties:false to every nested object, not just the root', () => {
    const schema: JsonSchemaNode = {
      type: 'object',
      properties: {
        outer: {
          type: 'object',
          properties: {
            inner: { type: 'string' },
          },
          required: ['inner'],
        },
      },
      required: ['outer'],
    };

    const converted = convertToOpenAiStrictSchema(schema);
    expect(converted.additionalProperties).toBe(false);
    const outer = (converted.properties as Record<string, JsonSchemaNode>).outer;
    expect(outer.additionalProperties).toBe(false);
    assertStrict(converted);
  });

  it('recurses through an array of objects', () => {
    const schema: JsonSchemaNode = {
      type: 'object',
      properties: {
        list: {
          type: 'array',
          items: {
            type: 'object',
            properties: { a: { type: 'number' } },
            required: ['a'],
          },
        },
      },
      required: ['list'],
    };

    const converted = convertToOpenAiStrictSchema(schema);
    assertStrict(converted);
    const list = (converted.properties as Record<string, JsonSchemaNode>).list;
    expect((list.items as JsonSchemaNode).additionalProperties).toBe(false);
  });
});

describe('convertToOpenAiStrictSchema — optional fields become nullable, not dropped', () => {
  it('keeps an optional property in `required` and unions its type with null', () => {
    const schema: JsonSchemaNode = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        nickname: { type: 'string' }, // optional: absent from `required` below
      },
      required: ['name'],
    };

    const converted = convertToOpenAiStrictSchema(schema);

    // Strict mode's rule: EVERY property must be listed in `required`,
    // optional or not — nullability is what actually makes it optional.
    expect(converted.required).toEqual(expect.arrayContaining(['name', 'nickname']));
    expect((converted.required as string[])).toHaveLength(2);

    const nickname = (converted.properties as Record<string, JsonSchemaNode>).nickname;
    expect(nickname.type).toEqual(expect.arrayContaining(['string', 'null']));
    expect((nickname.type as string[])).toHaveLength(2);

    // The required field is untouched — still a plain string, not nullable.
    const name = (converted.properties as Record<string, JsonSchemaNode>).name;
    expect(name.type).toBe('string');
  });

  it('adds null to an optional enum field\'s enum list, not just its type union', () => {
    const schema: JsonSchemaNode = {
      type: 'object',
      properties: {
        unit: { type: 'string', enum: ['kcal', 'kJ'] }, // optional
      },
      required: [],
    };

    const converted = convertToOpenAiStrictSchema(schema);
    const unit = (converted.properties as Record<string, JsonSchemaNode>).unit;
    expect(unit.type).toEqual(expect.arrayContaining(['string', 'null']));
    expect(unit.enum).toEqual(expect.arrayContaining(['kcal', 'kJ', null]));
    expect(converted.required).toEqual(['unit']);
  });

  it('leaves an already-required field\'s enum untouched (no null added)', () => {
    const schema: JsonSchemaNode = {
      type: 'object',
      properties: {
        unit: { type: 'string', enum: ['kcal', 'kJ'] },
      },
      required: ['unit'],
    };

    const converted = convertToOpenAiStrictSchema(schema);
    const unit = (converted.properties as Record<string, JsonSchemaNode>).unit;
    expect(unit.type).toBe('string');
    expect(unit.enum).toEqual(['kcal', 'kJ']);
  });

  it('makes an optional nested object nullable at the object level too', () => {
    const schema: JsonSchemaNode = {
      type: 'object',
      properties: {
        detail: {
          type: 'object',
          properties: { note: { type: 'string' } },
          required: ['note'],
        },
      },
      required: [], // `detail` itself is optional
    };

    const converted = convertToOpenAiStrictSchema(schema);
    const detail = (converted.properties as Record<string, JsonSchemaNode>).detail;
    // The object's own conversion still runs (additionalProperties/required
    // inside it), then the whole thing gets unioned with null.
    expect(detail.type).toEqual(expect.arrayContaining(['object', 'null']));
    expect(detail.additionalProperties).toBe(false);
    expect(converted.required).toEqual(['detail']);
  });
});


describe('micros_per_100g in the real food schema', () => {
  const converted = convertToOpenAiStrictSchema(FOOD_RESPONSE_SCHEMA as unknown as JsonSchemaNode);
  const item = ((converted.properties as Record<string, JsonSchemaNode>).items.items as JsonSchemaNode);
  const micros = (item.properties as Record<string, JsonSchemaNode>).micros_per_100g;

  it('has exactly the registry ids as keys', () => {
    expect(Object.keys(micros.properties as object).sort()).toEqual([...NUTRIENT_IDS].sort());
  });

  it('is optional on the item (nullable + still listed in required), and strict all the way down', () => {
    expect(micros.type).toEqual(['object', 'null']);
    expect(item.required as string[]).toContain('micros_per_100g');
    assertStrict(converted);
    // every micro key: nullable number AND present in `required`
    for (const id of NUTRIENT_IDS) {
      expect((micros.properties as Record<string, JsonSchemaNode>)[id].type).toEqual(['number', 'null']);
    }
    expect([...(micros.required as string[])].sort()).toEqual([...NUTRIENT_IDS].sort());
    expect(micros.additionalProperties).toBe(false);
  });

  it('keeps the base item fields required and non-nullable (micros did not loosen them)', () => {
    expect((item.properties as Record<string, JsonSchemaNode>).kcal_per_100g.type).toBe('number');
  });

  it('the response guard accepts items with, without, and with null micros', () => {
    const base = { name: 'x', grams: 1, kcal_per_100g: 1, energy_unit_detected: 'kcal', protein_per_100g: 0, carbs_per_100g: 0, fat_per_100g: 0, confidence: 'low', assumptions: '' };
    expect(isStructuredFoodResponse({ items: [base] })).toBe(true);
    expect(isStructuredFoodResponse({ items: [{ ...base, micros_per_100g: null }] })).toBe(true);
    expect(isStructuredFoodResponse({ items: [{ ...base, micros_per_100g: { iron: 1 } }] })).toBe(true);
  });
});
