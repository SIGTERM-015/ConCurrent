import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// The extension must run before the shared schema instances are created.
extendZodWithOpenApi(z);
