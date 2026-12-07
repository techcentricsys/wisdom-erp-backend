import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AccessGuard } from '../../access/access.guard.js';
import { InquiryService } from './inquiry.service.js';
import {
  CancelInquiryDto,
  CreateInquiryDto,
  SupplierRateSheetDto,
  ProductLinksDto,
  SendInquiryEmailDto,
  UpdateInquiryDto,
  UpdateSupplierRateSheetDto,
} from './dto/inquiry.dto.js';

@Controller('inquiries')
@UseGuards(AccessGuard)
export class InquiryController {
  constructor(private readonly inquiries: InquiryService) {}

  @Get('options')
  options(@Req() req: any) {
    return this.inquiries.options(req.accessUser);
  }

  @Post('options/customers')
  createCustomer(@Req() req: any, @Body() body: any) {
    return this.inquiries.createCustomer(req.accessUser, body);
  }

  @Patch('options/customers/:id')
  updateCustomer(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.inquiries.updateCustomer(req.accessUser, id, body);
  }

  @Delete('options/customers/:id')
  deleteCustomer(@Req() req: any, @Param('id') id: string) {
    return this.inquiries.deleteCustomer(req.accessUser, id);
  }

  @Post('options/suppliers')
  createSupplier(@Req() req: any, @Body() body: any) {
    return this.inquiries.createSupplier(req.accessUser, body);
  }

  @Patch('options/suppliers/:id')
  updateSupplier(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.inquiries.updateSupplier(req.accessUser, id, body);
  }

  @Delete('options/suppliers/:id')
  deleteSupplier(@Req() req: any, @Param('id') id: string) {
    return this.inquiries.deleteSupplier(req.accessUser, id);
  }

  @Post('options/products')
  createProduct(@Req() req: any, @Body() body: any) {
    return this.inquiries.createProduct(req.accessUser, body);
  }

  @Patch('options/products/:id')
  updateProduct(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.inquiries.updateProduct(req.accessUser, id, body);
  }

  @Delete('options/products/:id')
  deleteProduct(@Req() req: any, @Param('id') id: string) {
    return this.inquiries.deleteProduct(req.accessUser, id);
  }

  @Patch('options/products/:id/links')
  updateProductLinks(@Req() req: any, @Param('id') id: string, @Body() body: ProductLinksDto) {
    return this.inquiries.updateProductLinks(req.accessUser, id, body);
  }

  @Get()
  list(@Req() req: any, @Query('status') status?: string, @Query('search') search?: string) {
    return this.inquiries.list(req.accessUser, { status, search });
  }

  @Post()
  create(@Req() req: any, @Body() body: CreateInquiryDto) {
    return this.inquiries.create(req.accessUser, body);
  }

  @Get(':inquiryNo/rates')
  listRateSheets(@Req() req: any, @Param('inquiryNo') inquiryNo: string) {
    return this.inquiries.listRateSheets(req.accessUser, inquiryNo);
  }

  @Post(':inquiryNo/rates')
  addRateSheet(
    @Req() req: any,
    @Param('inquiryNo') inquiryNo: string,
    @Body() body: SupplierRateSheetDto,
  ) {
    return this.inquiries.addRateSheet(req.accessUser, inquiryNo, body);
  }

  @Patch('rate-sheets/:id')
  updateRateSheet(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: UpdateSupplierRateSheetDto,
  ) {
    return this.inquiries.updateRateSheet(req.accessUser, id, body);
  }

  @Delete('rate-sheets/:id')
  deleteRateSheet(@Req() req: any, @Param('id') id: string) {
    return this.inquiries.deleteRateSheet(req.accessUser, id);
  }

  @Post(':inquiryNo/email')
  sendInquiryEmail(@Req() req: any, @Param('inquiryNo') inquiryNo: string, @Body() body: SendInquiryEmailDto) {
    return this.inquiries.sendInquiryEmail(req.accessUser, inquiryNo, body);
  }

  @Get(':inquiryNo')
  findOne(@Req() req: any, @Param('inquiryNo') inquiryNo: string) {
    return this.inquiries.findOne(req.accessUser, inquiryNo);
  }

  @Patch(':inquiryNo/cancel')
  cancel(
    @Req() req: any,
    @Param('inquiryNo') inquiryNo: string,
    @Body() body: CancelInquiryDto,
  ) {
    return this.inquiries.cancel(req.accessUser, inquiryNo, body.cancelReason);
  }

  @Patch(':inquiryNo')
  update(
    @Req() req: any,
    @Param('inquiryNo') inquiryNo: string,
    @Body() body: UpdateInquiryDto,
  ) {
    return this.inquiries.update(req.accessUser, inquiryNo, body);
  }

  @Delete(':inquiryNo')
  delete(@Req() req: any, @Param('inquiryNo') inquiryNo: string) {
    return this.inquiries.delete(req.accessUser, inquiryNo);
  }
}
