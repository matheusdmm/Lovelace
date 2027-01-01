// Exercise a real compute pass before offering multi-GB WebGPU downloads.
export async function probeGPU() {
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: "high-performance",
  });
  if (!adapter) return null;
  const fp16 = adapter.features.has("shader-f16");
  const device = await adapter.requestDevice({
    requiredFeatures: fp16 ? ["shader-f16"] : [],
  });
  try {
    const output = device.createBuffer({
      size: 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const read = device.createBuffer({
      size: 4,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const module = device.createShaderModule({
      code: `
 @group(0) @binding(0) var<storage, read_write> result: array<u32>;
 @compute @workgroup_size(1) fn main(){result[0]=42u;}`,
    });
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: { module, entryPoint: "main" },
    });
    const commands = device.createCommandEncoder();
    const pass = commands.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: output } }],
      }),
    );
    pass.dispatchWorkgroups(1);
    pass.end();
    commands.copyBufferToBuffer(output, 0, read, 0, 4);
    device.queue.submit([commands.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    if (new Uint32Array(read.getMappedRange())[0] !== 42) return null;
    return { fp16 };
  } finally {
    device.destroy();
  }
}
