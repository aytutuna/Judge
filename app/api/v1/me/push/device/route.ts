import { deviceDeleteHandler, devicePutHandler } from "@/lib/push/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** PUT /api/v1/me/push/device: register or refresh this device's push token. */
export async function PUT(req: Request) {
  return devicePutHandler(req);
}

/** DELETE /api/v1/me/push/device: forget this device's token. */
export async function DELETE(req: Request) {
  return deviceDeleteHandler(req);
}
