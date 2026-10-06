import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsMongoId } from 'class-validator';

export class RefreshDeploymentDto {
  @ApiProperty({
    description: 'ID of the build whose deployment info to refresh',
    example: '507f1f77bcf86cd799439011',
  })
  @IsString()
  @IsNotEmpty()
  @IsMongoId()
  buildId: string;
}
