// @ts-nocheck
// Auto-generated AOT MikroORM compiled functions for Cloudflare Workers (workerd — zero eval)
/* eslint-disable */
export const mercatoWebCompiledFunctions: Record<string, unknown> = {
  __version: "7.1.14",
  "pkGetter-tenants_0": function(isEntityOrRef) {
// compiled pk getter for entity Tenant
return function(entity) {
  return entity.id;
}
  },
  "pkSerializer-tenants_0": function(isEntityOrRef, getCompositeKeyValue, getPrimaryKeyHash) {
// compiled pk serializer for entity Tenant
return function(entity) {
  return '' + entity.id;
}
  },
  "pkGetterConverted-tenants_0": function(isEntityOrRef) {
// compiled pk getter (with converted custom types) for entity Tenant
return function(entity) {
  return entity.id;
}
  },
  "pkGetter-organizations_1000": function(isEntityOrRef) {
// compiled pk getter for entity Organization
return function(entity) {
  return entity.id;
}
  },
  "pkSerializer-organizations_1000": function(isEntityOrRef, getCompositeKeyValue, getPrimaryKeyHash) {
// compiled pk serializer for entity Organization
return function(entity) {
  return '' + entity.id;
}
  },
  "pkGetterConverted-organizations_1000": function(isEntityOrRef) {
// compiled pk getter (with converted custom types) for entity Organization
return function(entity) {
  return entity.id;
}
  },
  "snapshotGenerator-tenants_0": function(clone, cloneEmbeddable, processDateProperty) {
return function(entity) {
  const ret = {};
  if (typeof entity.id !== 'undefined') {
    ret.id = clone(entity.id);
  }

  if (typeof entity.name !== 'undefined') {
    ret.name = clone(entity.name);
  }

  if (typeof entity.isActive !== 'undefined') {
    ret.isActive = entity.isActive;
  }

  if (typeof entity.createdAt !== 'undefined') {
    ret.createdAt = clone(processDateProperty(entity.createdAt));
  }

  if (typeof entity.updatedAt !== 'undefined') {
    ret.updatedAt = clone(processDateProperty(entity.updatedAt));
  }

  if (typeof entity.deletedAt !== 'undefined') {
    ret.deletedAt = clone(processDateProperty(entity.deletedAt));
  }

  return ret;
}
  },
  "resultMapper-tenants_0": function(PolymorphicRef, parseDate) {
// compiled mapper for entity Tenant
return function(result) {
  const ret = {};
  const mapped = {};
  if (typeof result.id !== 'undefined') {
    ret.id = result.id;
    mapped.id = true;
  }
  if (typeof result.name !== 'undefined') {
    ret.name = result.name;
    mapped.name = true;
  }
  if (typeof result.is_active !== 'undefined') {
    ret.isActive = result.is_active == null ? result.is_active : !!result.is_active;
    mapped.is_active = true;
  }
  if (typeof result.created_at !== 'undefined') {
    if (result.created_at == null || result.created_at instanceof Date) {
      ret.createdAt = result.created_at;
    } else if (typeof result.created_at === 'bigint') {
      ret.createdAt = parseDate(Number(result.created_at));
    } else if (typeof result.created_at === 'number' || result.created_at.includes('+') || result.created_at.lastIndexOf('-') > 10 || result.created_at.endsWith('Z')) {
      ret.createdAt = parseDate(result.created_at);
    } else {
      ret.createdAt = parseDate(result.created_at + 'Z');
    }
    mapped.created_at = true;
  }
  if (typeof result.updated_at !== 'undefined') {
    if (result.updated_at == null || result.updated_at instanceof Date) {
      ret.updatedAt = result.updated_at;
    } else if (typeof result.updated_at === 'bigint') {
      ret.updatedAt = parseDate(Number(result.updated_at));
    } else if (typeof result.updated_at === 'number' || result.updated_at.includes('+') || result.updated_at.lastIndexOf('-') > 10 || result.updated_at.endsWith('Z')) {
      ret.updatedAt = parseDate(result.updated_at);
    } else {
      ret.updatedAt = parseDate(result.updated_at + 'Z');
    }
    mapped.updated_at = true;
  }
  if (typeof result.deleted_at !== 'undefined') {
    if (result.deleted_at == null || result.deleted_at instanceof Date) {
      ret.deletedAt = result.deleted_at;
    } else if (typeof result.deleted_at === 'bigint') {
      ret.deletedAt = parseDate(Number(result.deleted_at));
    } else if (typeof result.deleted_at === 'number' || result.deleted_at.includes('+') || result.deleted_at.lastIndexOf('-') > 10 || result.deleted_at.endsWith('Z')) {
      ret.deletedAt = parseDate(result.deleted_at);
    } else {
      ret.deletedAt = parseDate(result.deleted_at + 'Z');
    }
    mapped.deleted_at = true;
  }
  for (let k in result) { if (Object.hasOwn(result, k) && !mapped[k] && ret[k] === undefined) ret[k] = result[k]; }
  return ret;
}
  },
  "comparator-tenants_0": function(compareArrays, compareBooleans, compareBuffers, compareObjects, equals) {
// compiled comparator for entity Tenant
return function(last, current, options) {
  const diff = {};
  if (current.id === null && last.id === undefined) {
    diff.id = current.id;
  } else if (current.id == null && last.id == null) {

  } else if ((current.id != null && last.id == null) || (current.id == null && last.id != null)) {
    diff.id = current.id;
  } else if (!equals(last.id, current.id)) {
    diff.id = current.id;
  }

  if (current.name === null && last.name === undefined) {
    diff.name = current.name;
  } else if (current.name == null && last.name == null) {

  } else if ((current.name != null && last.name == null) || (current.name == null && last.name != null)) {
    diff.name = current.name;
  } else if (!equals(last.name, current.name)) {
    diff.name = current.name;
  }

  if (current.isActive === null && last.isActive === undefined) {
    diff.isActive = current.isActive;
  } else if (current.isActive == null && last.isActive == null) {

  } else if ((current.isActive != null && last.isActive == null) || (current.isActive == null && last.isActive != null)) {
    diff.isActive = current.isActive;
  } else if (!compareBooleans(last.isActive, current.isActive)) {
    diff.isActive = current.isActive;
  }

  if (current.createdAt === null && last.createdAt === undefined) {
    diff.createdAt = current.createdAt;
  } else if (current.createdAt == null && last.createdAt == null) {

  } else if ((current.createdAt != null && last.createdAt == null) || (current.createdAt == null && last.createdAt != null)) {
    diff.createdAt = current.createdAt;
  } else if (last.createdAt.valueOf() !== current.createdAt.valueOf()) {
    diff.createdAt = current.createdAt;
  }

  if (current.updatedAt === null && last.updatedAt === undefined) {
    diff.updatedAt = current.updatedAt;
  } else if (current.updatedAt == null && last.updatedAt == null) {

  } else if ((current.updatedAt != null && last.updatedAt == null) || (current.updatedAt == null && last.updatedAt != null)) {
    diff.updatedAt = current.updatedAt;
  } else if (last.updatedAt.valueOf() !== current.updatedAt.valueOf()) {
    diff.updatedAt = current.updatedAt;
  }

  if (current.deletedAt === null && last.deletedAt === undefined) {
    diff.deletedAt = current.deletedAt;
  } else if (current.deletedAt == null && last.deletedAt == null) {

  } else if ((current.deletedAt != null && last.deletedAt == null) || (current.deletedAt == null && last.deletedAt != null)) {
    diff.deletedAt = current.deletedAt;
  } else if (last.deletedAt.valueOf() !== current.deletedAt.valueOf()) {
    diff.deletedAt = current.deletedAt;
  }

if (options?.includeInverseSides) {
}
  return diff;
}
  },
  "hydrator-tenants_0-full-false": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError, organizations_6) {
// compiled hydrator for entity Tenant ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
  if (data.name === null) {
    entity.name = null;
  } else if (typeof data.name !== 'undefined') {
    entity.name = data.name;
  }
  if (data.isActive === null) {
    entity.isActive = null;
  } else if (typeof data.isActive !== 'undefined') {
    entity.isActive = !!data.isActive;
  }
  if (data.createdAt === null) {
    entity.createdAt = null;
  } else if (typeof data.createdAt !== 'undefined') {
    if (data.createdAt instanceof Date) {
      entity.createdAt = data.createdAt;
    } else if (typeof data.createdAt === 'number' || data.createdAt.includes('+') || data.createdAt.lastIndexOf('-') > 10 || data.createdAt.endsWith('Z')) {
      entity.createdAt = new Date(data.createdAt);
    } else {
      entity.createdAt = new Date(data.createdAt + 'Z');
    }
  }
  if (data.updatedAt === null) {
    entity.updatedAt = null;
  } else if (typeof data.updatedAt !== 'undefined') {
    if (data.updatedAt instanceof Date) {
      entity.updatedAt = data.updatedAt;
    } else if (typeof data.updatedAt === 'number' || data.updatedAt.includes('+') || data.updatedAt.lastIndexOf('-') > 10 || data.updatedAt.endsWith('Z')) {
      entity.updatedAt = new Date(data.updatedAt);
    } else {
      entity.updatedAt = new Date(data.updatedAt + 'Z');
    }
  }
  if (data.deletedAt === null) {
    entity.deletedAt = null;
  } else if (typeof data.deletedAt !== 'undefined') {
    if (data.deletedAt instanceof Date) {
      entity.deletedAt = data.deletedAt;
    } else if (typeof data.deletedAt === 'number' || data.deletedAt.includes('+') || data.deletedAt.lastIndexOf('-') > 10 || data.deletedAt.endsWith('Z')) {
      entity.deletedAt = new Date(data.deletedAt);
    } else {
      entity.deletedAt = new Date(data.deletedAt + 'Z');
    }
  }
  const createCollectionItem_organizations = (value, entity) => {
    if (isPrimaryKey(value, false)) return factory.createReference(organizations_6, value, { convertCustomTypes, schema, normalizeAccessors, merge: true });
    if (value && isEntity(value)) return value;
    return factory.create(organizations_6, value, { newEntity, convertCustomTypes, schema, normalizeAccessors, merge: true });
  }
  if (data.organizations && !Array.isArray(data.organizations) && typeof data.organizations === 'object') {
    data.organizations = [data.organizations];
  }
  if (Array.isArray(data.organizations)) {
    const items = data.organizations.map(value => createCollectionItem_organizations(value, entity));
    const coll = Collection.create(entity, 'organizations', items, newEntity);
    if (newEntity) {
      coll.setDirty();
    } else {
      coll.takeSnapshot(true);
    }
  } else if (!entity.organizations && data.organizations instanceof Collection) {
    entity.organizations = data.organizations;
  } else if (!entity.organizations) {
    const coll = Collection.create(entity, 'organizations', undefined, newEntity);
    coll.setDirty(false);
  }
}
  },
  "hydrator-tenants_0-full-true": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError, organizations_13) {
// compiled hydrator for entity Tenant ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
  if (data.name === null) {
    entity.name = null;
  } else if (typeof data.name !== 'undefined') {
    entity.name = data.name;
  }
  if (data.isActive === null) {
    entity.isActive = null;
  } else if (typeof data.isActive !== 'undefined') {
    entity.isActive = !!data.isActive;
  }
  if (data.createdAt === null) {
    entity.createdAt = null;
  } else if (typeof data.createdAt !== 'undefined') {
    if (data.createdAt instanceof Date) {
      entity.createdAt = data.createdAt;
    } else if (typeof data.createdAt === 'number' || data.createdAt.includes('+') || data.createdAt.lastIndexOf('-') > 10 || data.createdAt.endsWith('Z')) {
      entity.createdAt = new Date(data.createdAt);
    } else {
      entity.createdAt = new Date(data.createdAt + 'Z');
    }
  }
  if (data.updatedAt === null) {
    entity.updatedAt = null;
  } else if (typeof data.updatedAt !== 'undefined') {
    if (data.updatedAt instanceof Date) {
      entity.updatedAt = data.updatedAt;
    } else if (typeof data.updatedAt === 'number' || data.updatedAt.includes('+') || data.updatedAt.lastIndexOf('-') > 10 || data.updatedAt.endsWith('Z')) {
      entity.updatedAt = new Date(data.updatedAt);
    } else {
      entity.updatedAt = new Date(data.updatedAt + 'Z');
    }
  }
  if (data.deletedAt === null) {
    entity.deletedAt = null;
  } else if (typeof data.deletedAt !== 'undefined') {
    if (data.deletedAt instanceof Date) {
      entity.deletedAt = data.deletedAt;
    } else if (typeof data.deletedAt === 'number' || data.deletedAt.includes('+') || data.deletedAt.lastIndexOf('-') > 10 || data.deletedAt.endsWith('Z')) {
      entity.deletedAt = new Date(data.deletedAt);
    } else {
      entity.deletedAt = new Date(data.deletedAt + 'Z');
    }
  }
  const createCollectionItem_organizations = (value, entity) => {
    if (isPrimaryKey(value, false)) return factory.createReference(organizations_13, value, { convertCustomTypes, schema, normalizeAccessors, merge: true });
    if (value && isEntity(value)) return value;
    return factory.create(organizations_13, value, { newEntity, convertCustomTypes, schema, normalizeAccessors, merge: true });
  }
  if (data.organizations && !Array.isArray(data.organizations) && typeof data.organizations === 'object') {
    data.organizations = [data.organizations];
  }
  if (Array.isArray(data.organizations)) {
    const items = data.organizations.map(value => createCollectionItem_organizations(value, entity));
    const coll = Collection.create(entity, 'organizations', items, newEntity);
    if (newEntity) {
      coll.setDirty();
    } else {
      coll.takeSnapshot(true);
    }
  } else if (!entity.organizations && data.organizations instanceof Collection) {
    entity.organizations = data.organizations;
  } else if (!entity.organizations) {
    const coll = Collection.create(entity, 'organizations', undefined, newEntity);
    coll.setDirty(false);
  }
}
  },
  "hydrator-tenants_0-reference-false": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError) {
// compiled hydrator for entity Tenant ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
}
  },
  "hydrator-tenants_0-reference-true": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError) {
// compiled hydrator for entity Tenant ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
}
  },
  "snapshotGenerator-organizations_1000": function(clone, cloneEmbeddable, toArray, EntityIdentifier, convertToDatabaseValue_ancestorIds, convertToDatabaseValue_childIds, convertToDatabaseValue_descendantIds, processDateProperty) {
return function(entity) {
  const ret = {};
  if (typeof entity.id !== 'undefined') {
    ret.id = clone(entity.id);
  }

  if (typeof entity.tenant !== 'undefined') {
    if (entity.tenant === null) {
      ret.tenant = null;
    } else if (entity.tenant?.__helper.__identifier && !entity.tenant.__helper.hasPrimaryKey()) {
      ret.tenant = entity.tenant?.__helper.__identifier;
    } else if (typeof entity.tenant !== 'undefined') {
      ret.tenant = toArray(entity.tenant.__helper.getPrimaryKey(true));
    }
  }

  if (typeof entity.name !== 'undefined') {
    ret.name = clone(entity.name);
  }

  if (typeof entity.slug !== 'undefined') {
    ret.slug = clone(entity.slug);
  }

  if (typeof entity.logoUrl !== 'undefined') {
    ret.logoUrl = clone(entity.logoUrl);
  }

  if (typeof entity.logoPreserveAspectRatio !== 'undefined') {
    ret.logoPreserveAspectRatio = entity.logoPreserveAspectRatio;
  }

  if (typeof entity.isActive !== 'undefined') {
    ret.isActive = entity.isActive;
  }

  if (typeof entity.parentId !== 'undefined') {
    ret.parentId = clone(entity.parentId);
  }

  if (typeof entity.rootId !== 'undefined') {
    ret.rootId = clone(entity.rootId);
  }

  if (typeof entity.treePath !== 'undefined') {
    ret.treePath = clone(entity.treePath);
  }

  if (typeof entity.depth !== 'undefined') {
    ret.depth = clone(entity.depth);
  }

  if (typeof entity.ancestorIds !== 'undefined') {
    ret.ancestorIds = clone(convertToDatabaseValue_ancestorIds(entity.ancestorIds));
  }

  if (typeof entity.childIds !== 'undefined') {
    ret.childIds = clone(convertToDatabaseValue_childIds(entity.childIds));
  }

  if (typeof entity.descendantIds !== 'undefined') {
    ret.descendantIds = clone(convertToDatabaseValue_descendantIds(entity.descendantIds));
  }

  if (typeof entity.createdAt !== 'undefined') {
    ret.createdAt = clone(processDateProperty(entity.createdAt));
  }

  if (typeof entity.updatedAt !== 'undefined') {
    ret.updatedAt = clone(processDateProperty(entity.updatedAt));
  }

  if (typeof entity.deletedAt !== 'undefined') {
    ret.deletedAt = clone(processDateProperty(entity.deletedAt));
  }

  return ret;
}
  },
  "resultMapper-organizations_1000": function(PolymorphicRef, parseDate) {
// compiled mapper for entity Organization
return function(result) {
  const ret = {};
  const mapped = {};
  if (typeof result.id !== 'undefined') {
    ret.id = result.id;
    mapped.id = true;
  }
  if (typeof result.tenant_id !== 'undefined') {
    ret.tenant = result.tenant_id;
    mapped.tenant_id = true;
  }
  if (typeof result.name !== 'undefined') {
    ret.name = result.name;
    mapped.name = true;
  }
  if (typeof result.slug !== 'undefined') {
    ret.slug = result.slug;
    mapped.slug = true;
  }
  if (typeof result.logo_url !== 'undefined') {
    ret.logoUrl = result.logo_url;
    mapped.logo_url = true;
  }
  if (typeof result.logo_preserve_aspect_ratio !== 'undefined') {
    ret.logoPreserveAspectRatio = result.logo_preserve_aspect_ratio == null ? result.logo_preserve_aspect_ratio : !!result.logo_preserve_aspect_ratio;
    mapped.logo_preserve_aspect_ratio = true;
  }
  if (typeof result.is_active !== 'undefined') {
    ret.isActive = result.is_active == null ? result.is_active : !!result.is_active;
    mapped.is_active = true;
  }
  if (typeof result.parent_id !== 'undefined') {
    ret.parentId = result.parent_id;
    mapped.parent_id = true;
  }
  if (typeof result.root_id !== 'undefined') {
    ret.rootId = result.root_id;
    mapped.root_id = true;
  }
  if (typeof result.tree_path !== 'undefined') {
    ret.treePath = result.tree_path;
    mapped.tree_path = true;
  }
  if (typeof result.depth !== 'undefined') {
    ret.depth = result.depth;
    mapped.depth = true;
  }
  if (typeof result.ancestor_ids !== 'undefined') {
    ret.ancestorIds = result.ancestor_ids;
    mapped.ancestor_ids = true;
  }
  if (typeof result.child_ids !== 'undefined') {
    ret.childIds = result.child_ids;
    mapped.child_ids = true;
  }
  if (typeof result.descendant_ids !== 'undefined') {
    ret.descendantIds = result.descendant_ids;
    mapped.descendant_ids = true;
  }
  if (typeof result.created_at !== 'undefined') {
    if (result.created_at == null || result.created_at instanceof Date) {
      ret.createdAt = result.created_at;
    } else if (typeof result.created_at === 'bigint') {
      ret.createdAt = parseDate(Number(result.created_at));
    } else if (typeof result.created_at === 'number' || result.created_at.includes('+') || result.created_at.lastIndexOf('-') > 10 || result.created_at.endsWith('Z')) {
      ret.createdAt = parseDate(result.created_at);
    } else {
      ret.createdAt = parseDate(result.created_at + 'Z');
    }
    mapped.created_at = true;
  }
  if (typeof result.updated_at !== 'undefined') {
    if (result.updated_at == null || result.updated_at instanceof Date) {
      ret.updatedAt = result.updated_at;
    } else if (typeof result.updated_at === 'bigint') {
      ret.updatedAt = parseDate(Number(result.updated_at));
    } else if (typeof result.updated_at === 'number' || result.updated_at.includes('+') || result.updated_at.lastIndexOf('-') > 10 || result.updated_at.endsWith('Z')) {
      ret.updatedAt = parseDate(result.updated_at);
    } else {
      ret.updatedAt = parseDate(result.updated_at + 'Z');
    }
    mapped.updated_at = true;
  }
  if (typeof result.deleted_at !== 'undefined') {
    if (result.deleted_at == null || result.deleted_at instanceof Date) {
      ret.deletedAt = result.deleted_at;
    } else if (typeof result.deleted_at === 'bigint') {
      ret.deletedAt = parseDate(Number(result.deleted_at));
    } else if (typeof result.deleted_at === 'number' || result.deleted_at.includes('+') || result.deleted_at.lastIndexOf('-') > 10 || result.deleted_at.endsWith('Z')) {
      ret.deletedAt = parseDate(result.deleted_at);
    } else {
      ret.deletedAt = parseDate(result.deleted_at + 'Z');
    }
    mapped.deleted_at = true;
  }
  for (let k in result) { if (Object.hasOwn(result, k) && !mapped[k] && ret[k] === undefined) ret[k] = result[k]; }
  return ret;
}
  },
  "comparator-organizations_1000": function(compareArrays, compareBooleans, compareBuffers, compareObjects, equals) {
// compiled comparator for entity Organization
return function(last, current, options) {
  const diff = {};
  if (current.id === null && last.id === undefined) {
    diff.id = current.id;
  } else if (current.id == null && last.id == null) {

  } else if ((current.id != null && last.id == null) || (current.id == null && last.id != null)) {
    diff.id = current.id;
  } else if (!equals(last.id, current.id)) {
    diff.id = current.id;
  }

  if (current.tenant === null && last.tenant === undefined) {
    diff.tenant = current.tenant;
  } else if (current.tenant == null && last.tenant == null) {

  } else if ((current.tenant != null && last.tenant == null) || (current.tenant == null && last.tenant != null)) {
    diff.tenant = current.tenant;
  } else if (!equals(last.tenant, current.tenant)) {
    diff.tenant = current.tenant;
  }

  if (current.name === null && last.name === undefined) {
    diff.name = current.name;
  } else if (current.name == null && last.name == null) {

  } else if ((current.name != null && last.name == null) || (current.name == null && last.name != null)) {
    diff.name = current.name;
  } else if (!equals(last.name, current.name)) {
    diff.name = current.name;
  }

  if (current.slug === null && last.slug === undefined) {
    diff.slug = current.slug;
  } else if (current.slug == null && last.slug == null) {

  } else if ((current.slug != null && last.slug == null) || (current.slug == null && last.slug != null)) {
    diff.slug = current.slug;
  } else if (!equals(last.slug, current.slug)) {
    diff.slug = current.slug;
  }

  if (current.logoUrl === null && last.logoUrl === undefined) {
    diff.logoUrl = current.logoUrl;
  } else if (current.logoUrl == null && last.logoUrl == null) {

  } else if ((current.logoUrl != null && last.logoUrl == null) || (current.logoUrl == null && last.logoUrl != null)) {
    diff.logoUrl = current.logoUrl;
  } else if (!equals(last.logoUrl, current.logoUrl)) {
    diff.logoUrl = current.logoUrl;
  }

  if (current.logoPreserveAspectRatio === null && last.logoPreserveAspectRatio === undefined) {
    diff.logoPreserveAspectRatio = current.logoPreserveAspectRatio;
  } else if (current.logoPreserveAspectRatio == null && last.logoPreserveAspectRatio == null) {

  } else if ((current.logoPreserveAspectRatio != null && last.logoPreserveAspectRatio == null) || (current.logoPreserveAspectRatio == null && last.logoPreserveAspectRatio != null)) {
    diff.logoPreserveAspectRatio = current.logoPreserveAspectRatio;
  } else if (!compareBooleans(last.logoPreserveAspectRatio, current.logoPreserveAspectRatio)) {
    diff.logoPreserveAspectRatio = current.logoPreserveAspectRatio;
  }

  if (current.isActive === null && last.isActive === undefined) {
    diff.isActive = current.isActive;
  } else if (current.isActive == null && last.isActive == null) {

  } else if ((current.isActive != null && last.isActive == null) || (current.isActive == null && last.isActive != null)) {
    diff.isActive = current.isActive;
  } else if (!compareBooleans(last.isActive, current.isActive)) {
    diff.isActive = current.isActive;
  }

  if (current.parentId === null && last.parentId === undefined) {
    diff.parentId = current.parentId;
  } else if (current.parentId == null && last.parentId == null) {

  } else if ((current.parentId != null && last.parentId == null) || (current.parentId == null && last.parentId != null)) {
    diff.parentId = current.parentId;
  } else if (!equals(last.parentId, current.parentId)) {
    diff.parentId = current.parentId;
  }

  if (current.rootId === null && last.rootId === undefined) {
    diff.rootId = current.rootId;
  } else if (current.rootId == null && last.rootId == null) {

  } else if ((current.rootId != null && last.rootId == null) || (current.rootId == null && last.rootId != null)) {
    diff.rootId = current.rootId;
  } else if (!equals(last.rootId, current.rootId)) {
    diff.rootId = current.rootId;
  }

  if (current.treePath === null && last.treePath === undefined) {
    diff.treePath = current.treePath;
  } else if (current.treePath == null && last.treePath == null) {

  } else if ((current.treePath != null && last.treePath == null) || (current.treePath == null && last.treePath != null)) {
    diff.treePath = current.treePath;
  } else if (!equals(last.treePath, current.treePath)) {
    diff.treePath = current.treePath;
  }

  if (current.depth === null && last.depth === undefined) {
    diff.depth = current.depth;
  } else if (current.depth == null && last.depth == null) {

  } else if ((current.depth != null && last.depth == null) || (current.depth == null && last.depth != null)) {
    diff.depth = current.depth;
  } else if (!equals(last.depth, current.depth)) {
    diff.depth = current.depth;
  }

  if (current.ancestorIds === null && last.ancestorIds === undefined) {
    diff.ancestorIds = current.ancestorIds;
  } else if (current.ancestorIds == null && last.ancestorIds == null) {

  } else if ((current.ancestorIds != null && last.ancestorIds == null) || (current.ancestorIds == null && last.ancestorIds != null)) {
    diff.ancestorIds = current.ancestorIds;
  } else if (!equals(last.ancestorIds, current.ancestorIds)) {
    diff.ancestorIds = current.ancestorIds;
  }

  if (current.childIds === null && last.childIds === undefined) {
    diff.childIds = current.childIds;
  } else if (current.childIds == null && last.childIds == null) {

  } else if ((current.childIds != null && last.childIds == null) || (current.childIds == null && last.childIds != null)) {
    diff.childIds = current.childIds;
  } else if (!equals(last.childIds, current.childIds)) {
    diff.childIds = current.childIds;
  }

  if (current.descendantIds === null && last.descendantIds === undefined) {
    diff.descendantIds = current.descendantIds;
  } else if (current.descendantIds == null && last.descendantIds == null) {

  } else if ((current.descendantIds != null && last.descendantIds == null) || (current.descendantIds == null && last.descendantIds != null)) {
    diff.descendantIds = current.descendantIds;
  } else if (!equals(last.descendantIds, current.descendantIds)) {
    diff.descendantIds = current.descendantIds;
  }

  if (current.createdAt === null && last.createdAt === undefined) {
    diff.createdAt = current.createdAt;
  } else if (current.createdAt == null && last.createdAt == null) {

  } else if ((current.createdAt != null && last.createdAt == null) || (current.createdAt == null && last.createdAt != null)) {
    diff.createdAt = current.createdAt;
  } else if (last.createdAt.valueOf() !== current.createdAt.valueOf()) {
    diff.createdAt = current.createdAt;
  }

  if (current.updatedAt === null && last.updatedAt === undefined) {
    diff.updatedAt = current.updatedAt;
  } else if (current.updatedAt == null && last.updatedAt == null) {

  } else if ((current.updatedAt != null && last.updatedAt == null) || (current.updatedAt == null && last.updatedAt != null)) {
    diff.updatedAt = current.updatedAt;
  } else if (last.updatedAt.valueOf() !== current.updatedAt.valueOf()) {
    diff.updatedAt = current.updatedAt;
  }

  if (current.deletedAt === null && last.deletedAt === undefined) {
    diff.deletedAt = current.deletedAt;
  } else if (current.deletedAt == null && last.deletedAt == null) {

  } else if ((current.deletedAt != null && last.deletedAt == null) || (current.deletedAt == null && last.deletedAt != null)) {
    diff.deletedAt = current.deletedAt;
  } else if (last.deletedAt.valueOf() !== current.deletedAt.valueOf()) {
    diff.deletedAt = current.deletedAt;
  }

if (options?.includeInverseSides) {
}
  return diff;
}
  },
  "hydrator-organizations_1000-full-false": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError, tenants_17, tenants_18, convertToJSValue_ancestorIds, convertToDatabaseValue_ancestorIds, convertToJSValue_childIds, convertToDatabaseValue_childIds, convertToJSValue_descendantIds, convertToDatabaseValue_descendantIds) {
// compiled hydrator for entity Organization ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
  if (data.tenant === null) {
    entity.tenant = null;
  } else if (typeof data.tenant !== 'undefined') {
    if (isPrimaryKey(data.tenant, true)) {
      entity.tenant = factory.createReference(tenants_17, data.tenant, { merge: true, convertCustomTypes, normalizeAccessors, schema });
    } else if (data.tenant && typeof data.tenant === 'object') {
      entity.tenant = factory.create(tenants_18, data.tenant, { initialized: true, merge: true, newEntity, convertCustomTypes, normalizeAccessors, schema });
    }
  }
  if (data.name === null) {
    entity.name = null;
  } else if (typeof data.name !== 'undefined') {
    entity.name = data.name;
  }
  if (data.slug === null) {
    entity.slug = null;
  } else if (typeof data.slug !== 'undefined') {
    entity.slug = data.slug;
  }
  if (data.logoUrl === null) {
    entity.logoUrl = null;
  } else if (typeof data.logoUrl !== 'undefined') {
    entity.logoUrl = data.logoUrl;
  }
  if (data.logoPreserveAspectRatio === null) {
    entity.logoPreserveAspectRatio = null;
  } else if (typeof data.logoPreserveAspectRatio !== 'undefined') {
    entity.logoPreserveAspectRatio = !!data.logoPreserveAspectRatio;
  }
  if (data.isActive === null) {
    entity.isActive = null;
  } else if (typeof data.isActive !== 'undefined') {
    entity.isActive = !!data.isActive;
  }
  if (data.parentId === null) {
    entity.parentId = null;
  } else if (typeof data.parentId !== 'undefined') {
    entity.parentId = data.parentId;
  }
  if (data.rootId === null) {
    entity.rootId = null;
  } else if (typeof data.rootId !== 'undefined') {
    entity.rootId = data.rootId;
  }
  if (data.treePath === null) {
    entity.treePath = null;
  } else if (typeof data.treePath !== 'undefined') {
    entity.treePath = data.treePath;
  }
  if (data.depth === null) {
    entity.depth = null;
  } else if (typeof data.depth !== 'undefined') {
    entity.depth = data.depth;
  }
  if (data.ancestorIds === null) {
    entity.ancestorIds = null;
  } else if (typeof data.ancestorIds !== 'undefined') {
    if (convertCustomTypes) {
      const value = convertToJSValue_ancestorIds(data.ancestorIds);
      data.ancestorIds = convertToDatabaseValue_ancestorIds(value);
      entity.ancestorIds = value;
    } else {
      entity.ancestorIds = data.ancestorIds;
    }
  }
  if (data.childIds === null) {
    entity.childIds = null;
  } else if (typeof data.childIds !== 'undefined') {
    if (convertCustomTypes) {
      const value = convertToJSValue_childIds(data.childIds);
      data.childIds = convertToDatabaseValue_childIds(value);
      entity.childIds = value;
    } else {
      entity.childIds = data.childIds;
    }
  }
  if (data.descendantIds === null) {
    entity.descendantIds = null;
  } else if (typeof data.descendantIds !== 'undefined') {
    if (convertCustomTypes) {
      const value = convertToJSValue_descendantIds(data.descendantIds);
      data.descendantIds = convertToDatabaseValue_descendantIds(value);
      entity.descendantIds = value;
    } else {
      entity.descendantIds = data.descendantIds;
    }
  }
  if (data.createdAt === null) {
    entity.createdAt = null;
  } else if (typeof data.createdAt !== 'undefined') {
    if (data.createdAt instanceof Date) {
      entity.createdAt = data.createdAt;
    } else if (typeof data.createdAt === 'number' || data.createdAt.includes('+') || data.createdAt.lastIndexOf('-') > 10 || data.createdAt.endsWith('Z')) {
      entity.createdAt = new Date(data.createdAt);
    } else {
      entity.createdAt = new Date(data.createdAt + 'Z');
    }
  }
  if (data.updatedAt === null) {
    entity.updatedAt = null;
  } else if (typeof data.updatedAt !== 'undefined') {
    if (data.updatedAt instanceof Date) {
      entity.updatedAt = data.updatedAt;
    } else if (typeof data.updatedAt === 'number' || data.updatedAt.includes('+') || data.updatedAt.lastIndexOf('-') > 10 || data.updatedAt.endsWith('Z')) {
      entity.updatedAt = new Date(data.updatedAt);
    } else {
      entity.updatedAt = new Date(data.updatedAt + 'Z');
    }
  }
  if (data.deletedAt === null) {
    entity.deletedAt = null;
  } else if (typeof data.deletedAt !== 'undefined') {
    if (data.deletedAt instanceof Date) {
      entity.deletedAt = data.deletedAt;
    } else if (typeof data.deletedAt === 'number' || data.deletedAt.includes('+') || data.deletedAt.lastIndexOf('-') > 10 || data.deletedAt.endsWith('Z')) {
      entity.deletedAt = new Date(data.deletedAt);
    } else {
      entity.deletedAt = new Date(data.deletedAt + 'Z');
    }
  }
}
  },
  "hydrator-organizations_1000-full-true": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError, tenants_35, tenants_36, convertToJSValue_ancestorIds, convertToDatabaseValue_ancestorIds, convertToJSValue_childIds, convertToDatabaseValue_childIds, convertToJSValue_descendantIds, convertToDatabaseValue_descendantIds) {
// compiled hydrator for entity Organization ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
  if (data.tenant === null) {
    entity.tenant = null;
  } else if (typeof data.tenant !== 'undefined') {
    if (isPrimaryKey(data.tenant, true)) {
      entity.tenant = factory.createReference(tenants_35, data.tenant, { merge: true, convertCustomTypes, normalizeAccessors, schema });
    } else if (data.tenant && typeof data.tenant === 'object') {
      entity.tenant = factory.create(tenants_36, data.tenant, { initialized: true, merge: true, newEntity, convertCustomTypes, normalizeAccessors, schema });
    }
  }
  if (data.name === null) {
    entity.name = null;
  } else if (typeof data.name !== 'undefined') {
    entity.name = data.name;
  }
  if (data.slug === null) {
    entity.slug = null;
  } else if (typeof data.slug !== 'undefined') {
    entity.slug = data.slug;
  }
  if (data.logoUrl === null) {
    entity.logoUrl = null;
  } else if (typeof data.logoUrl !== 'undefined') {
    entity.logoUrl = data.logoUrl;
  }
  if (data.logoPreserveAspectRatio === null) {
    entity.logoPreserveAspectRatio = null;
  } else if (typeof data.logoPreserveAspectRatio !== 'undefined') {
    entity.logoPreserveAspectRatio = !!data.logoPreserveAspectRatio;
  }
  if (data.isActive === null) {
    entity.isActive = null;
  } else if (typeof data.isActive !== 'undefined') {
    entity.isActive = !!data.isActive;
  }
  if (data.parentId === null) {
    entity.parentId = null;
  } else if (typeof data.parentId !== 'undefined') {
    entity.parentId = data.parentId;
  }
  if (data.rootId === null) {
    entity.rootId = null;
  } else if (typeof data.rootId !== 'undefined') {
    entity.rootId = data.rootId;
  }
  if (data.treePath === null) {
    entity.treePath = null;
  } else if (typeof data.treePath !== 'undefined') {
    entity.treePath = data.treePath;
  }
  if (data.depth === null) {
    entity.depth = null;
  } else if (typeof data.depth !== 'undefined') {
    entity.depth = data.depth;
  }
  if (data.ancestorIds === null) {
    entity.ancestorIds = null;
  } else if (typeof data.ancestorIds !== 'undefined') {
    if (convertCustomTypes) {
      const value = convertToJSValue_ancestorIds(data.ancestorIds);
      data.ancestorIds = convertToDatabaseValue_ancestorIds(value);
      entity.ancestorIds = value;
    } else {
      entity.ancestorIds = data.ancestorIds;
    }
  }
  if (data.childIds === null) {
    entity.childIds = null;
  } else if (typeof data.childIds !== 'undefined') {
    if (convertCustomTypes) {
      const value = convertToJSValue_childIds(data.childIds);
      data.childIds = convertToDatabaseValue_childIds(value);
      entity.childIds = value;
    } else {
      entity.childIds = data.childIds;
    }
  }
  if (data.descendantIds === null) {
    entity.descendantIds = null;
  } else if (typeof data.descendantIds !== 'undefined') {
    if (convertCustomTypes) {
      const value = convertToJSValue_descendantIds(data.descendantIds);
      data.descendantIds = convertToDatabaseValue_descendantIds(value);
      entity.descendantIds = value;
    } else {
      entity.descendantIds = data.descendantIds;
    }
  }
  if (data.createdAt === null) {
    entity.createdAt = null;
  } else if (typeof data.createdAt !== 'undefined') {
    if (data.createdAt instanceof Date) {
      entity.createdAt = data.createdAt;
    } else if (typeof data.createdAt === 'number' || data.createdAt.includes('+') || data.createdAt.lastIndexOf('-') > 10 || data.createdAt.endsWith('Z')) {
      entity.createdAt = new Date(data.createdAt);
    } else {
      entity.createdAt = new Date(data.createdAt + 'Z');
    }
  }
  if (data.updatedAt === null) {
    entity.updatedAt = null;
  } else if (typeof data.updatedAt !== 'undefined') {
    if (data.updatedAt instanceof Date) {
      entity.updatedAt = data.updatedAt;
    } else if (typeof data.updatedAt === 'number' || data.updatedAt.includes('+') || data.updatedAt.lastIndexOf('-') > 10 || data.updatedAt.endsWith('Z')) {
      entity.updatedAt = new Date(data.updatedAt);
    } else {
      entity.updatedAt = new Date(data.updatedAt + 'Z');
    }
  }
  if (data.deletedAt === null) {
    entity.deletedAt = null;
  } else if (typeof data.deletedAt !== 'undefined') {
    if (data.deletedAt instanceof Date) {
      entity.deletedAt = data.deletedAt;
    } else if (typeof data.deletedAt === 'number' || data.deletedAt.includes('+') || data.deletedAt.lastIndexOf('-') > 10 || data.deletedAt.endsWith('Z')) {
      entity.deletedAt = new Date(data.deletedAt);
    } else {
      entity.deletedAt = new Date(data.deletedAt + 'Z');
    }
  }
}
  },
  "hydrator-organizations_1000-reference-false": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError) {
// compiled hydrator for entity Organization ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
}
  },
  "hydrator-organizations_1000-reference-true": function(isPrimaryKey, isEntity, isScalarReference, Collection, Reference, PolymorphicRef, ValidationError) {
// compiled hydrator for entity Organization ( normalized)
return function(entity, data, factory, newEntity, convertCustomTypes, schema, parentSchema, normalizeAccessors) {
  if (data.id === null) {
    entity.id = null;
  } else if (typeof data.id !== 'undefined') {
    entity.id = data.id;
  }
}
  },
}
