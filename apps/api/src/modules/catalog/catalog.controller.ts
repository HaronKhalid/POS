import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMember,
  RequirePermission,
} from '../../access/access.decorators.js';
import type { MemberContext } from '../../access/member-context.js';
import {
  categorySchema,
  createProductSchema,
  listProductsSchema,
  lookupSchema,
  syncSchema,
  updateCategorySchema,
  updateProductSchema,
  type CreateProductInput,
  type ListProductsQuery,
  type UpdateProductInput,
} from './catalog.schemas.js';
import { CatalogService } from './catalog.service.js';

const uuid = z.uuid();

@Controller('organizations/:organizationId')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('products')
  @RequirePermission('products.view')
  list(
    @CurrentMember() member: MemberContext,
    @Query({ schema: listProductsSchema }) query: ListProductsQuery,
  ) {
    return this.catalog.list(member, query);
  }

  /** Scanner lookup: `?barcode=`. 404 = unknown barcode. Declared before `:productId`. */
  @Get('products/lookup')
  @RequirePermission('products.view')
  lookup(
    @CurrentMember() member: MemberContext,
    @Query({ schema: lookupSchema }) query: { barcode: string },
  ) {
    return this.catalog.lookup(member, query.barcode);
  }

  @Get('products/:productId')
  @RequirePermission('products.view')
  get(
    @CurrentMember() member: MemberContext,
    @Param('productId', { schema: uuid }) productId: string,
  ) {
    return this.catalog.get(member, productId);
  }

  @Post('products')
  @RequirePermission('products.create')
  create(
    @CurrentMember() member: MemberContext,
    @Body({ schema: createProductSchema }) body: CreateProductInput,
  ) {
    return this.catalog.create(member, body);
  }

  /** Changing a selling or wholesale price additionally needs `prices.update`. */
  @Patch('products/:productId')
  @RequirePermission('products.update')
  update(
    @CurrentMember() member: MemberContext,
    @Param('productId', { schema: uuid }) productId: string,
    @Body({ schema: updateProductSchema }) body: UpdateProductInput,
  ) {
    return this.catalog.update(member, productId, body);
  }

  @Get('categories')
  @RequirePermission('products.view')
  listCategories(@CurrentMember() member: MemberContext) {
    return this.catalog.listCategories(member);
  }

  @Post('categories')
  @RequirePermission('products.create')
  createCategory(
    @CurrentMember() member: MemberContext,
    @Body({ schema: categorySchema }) body: { name: string },
  ) {
    return this.catalog.createCategory(member, body.name);
  }

  @Patch('categories/:categoryId')
  @RequirePermission('products.update')
  updateCategory(
    @CurrentMember() member: MemberContext,
    @Param('categoryId', { schema: uuid }) categoryId: string,
    @Body({ schema: updateCategorySchema })
    body: z.infer<typeof updateCategorySchema>,
  ) {
    return this.catalog.updateCategory(member, categoryId, body);
  }

  /** Offline cache feed for devices: `?since=<cursor>&limit=`. */
  @Get('sync/catalog')
  @RequirePermission('products.view')
  changes(
    @CurrentMember() member: MemberContext,
    @Query({ schema: syncSchema }) query: z.infer<typeof syncSchema>,
  ) {
    return this.catalog.changes(member, query.since, query.limit);
  }
}
