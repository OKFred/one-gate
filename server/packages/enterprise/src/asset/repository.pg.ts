import {
  activate,
  add,
  findById,
  findPage,
  retire,
  update,
} from "./repositories/asset-core.pg";
import {
  addIdentifier,
  identifiers,
  updateIdentifier,
} from "./repositories/asset-identifier.pg";
import {
  assign,
  assignments,
  bind,
  bindings,
  closeAssignment,
  closeBinding,
} from "./repositories/asset-relation.pg";
import { mappingPage, resolve } from "./repositories/asset-mapping.pg";

export const postgresAssetRepository = {
  findPage,
  findById,
  add,
  update,
  retire,
  activate,
  identifiers,
  addIdentifier,
  updateIdentifier,
  assignments,
  assign,
  closeAssignment,
  bindings,
  bind,
  closeBinding,
  resolve,
  mappingPage,
};
