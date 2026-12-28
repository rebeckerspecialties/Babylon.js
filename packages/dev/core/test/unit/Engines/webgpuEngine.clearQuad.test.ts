/**
 * @vitest-environment happy-dom
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { EngineStore } from "core/Engines/engineStore";
import { WebGPUEngine } from "core/Engines/webgpuEngine.pure";
import { type Effect } from "core/Materials/effect.pure";
import { Deferred } from "core/Misc/deferred";
import { Observable } from "core/Misc/observable.pure";

// A shader module that compiles without messages
function CreateShaderModule(): GPUShaderModule {
    return { getCompilationInfo: async () => ({ messages: [] }) } as unknown as GPUShaderModule;
}

function MockWebGPU() {
    const device = {
        features: new Set(),
        limits: {},
        addEventListener: vi.fn(),
        createBuffer: vi.fn(() => ({ destroy: vi.fn() })),
        createCommandEncoder: vi.fn(),
        createRenderPipeline: vi.fn(() => ({ getBindGroupLayout: vi.fn() })),
        createSampler: vi.fn(),
        createShaderModule: vi.fn((_descriptor: GPUShaderModuleDescriptor) => CreateShaderModule()),
        destroy: vi.fn(),
        queue: { writeBuffer: vi.fn() },
    };
    vi.stubGlobal("navigator", {
        userAgent: navigator.userAgent,
        gpu: {
            getPreferredCanvasFormat: () => "bgra8unorm",
            requestAdapter: vi.fn().mockResolvedValue({ features: new Set(), limits: {}, info: {}, requestDevice: vi.fn().mockResolvedValue(device) }),
        },
    });
    return device;
}

function CreateEngineWithoutSwapChain(): WebGPUEngine {
    const engine = new WebGPUEngine(document.createElement("canvas"));
    return Object.assign(engine, { _initializeContextAndSwapChain: vi.fn(), _initializeMainAttachments: vi.fn(), resize: vi.fn() });
}

describe("WebGPUEngine clear quad initialization", () => {
    afterEach(() => {
        for (const engine of EngineStore.Instances.slice()) {
            engine.dispose();
        }
        vi.doUnmock("core/ShadersWGSL/clearQuad.vertex");
        vi.unstubAllGlobals();
    });

    it("waits for the clear quad shaders before completing initAsync", async () => {
        const shaderImportStarted = new Deferred<void>();
        const finishShaderImport = new Deferred<void>();
        vi.doMock("core/ShadersWGSL/clearQuad.vertex", async (importOriginal) => {
            shaderImportStarted.resolve();
            await finishShaderImport.promise;
            return await importOriginal();
        });

        const device = MockWebGPU();
        const engine = CreateEngineWithoutSwapChain();

        const initialized = vi.fn();
        const initialization = (async () => {
            await engine.initAsync();
            initialized();
        })();
        try {
            await shaderImportStarted.promise;
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            expect(initialized).not.toHaveBeenCalled();
        } finally {
            finishShaderImport.resolve();
            await initialization;
        }

        expect(device.createShaderModule).toHaveBeenCalledWith(expect.objectContaining({ label: "vertex" }));
        expect(device.createShaderModule).toHaveBeenCalledWith(expect.objectContaining({ label: "fragment" }));
    });

    it("completes initAsync when the clear effect becomes ready during error observer registration", async () => {
        MockWebGPU();
        const engine = CreateEngineWithoutSwapChain();
        const becameReady = vi.fn();
        vi.spyOn(engine, "_createUncachedEffect").mockImplementation((...args) => {
            const effect = WebGPUEngine.prototype._createUncachedEffect.call(engine, ...args);
            // Report the synchronously compiled WGSL effect as pending until observer setup.
            const isReady = vi.spyOn(effect, "isReady").mockReturnValue(false);
            effect.onErrorObservable = new Observable<Effect>(() => {
                isReady.mockRestore();
                effect.onCompileObservable.notifyObservers(effect);
                effect.onCompileObservable.clear();
                becameReady();
            });
            return effect;
        });

        await engine.initAsync();

        expect(becameReady).toHaveBeenCalledOnce();
    });

    it("rejects creation and releases the engine when clear quad preparation fails", async () => {
        const device = MockWebGPU();
        device.createShaderModule.mockImplementation(({ label }) => {
            if (label === "vertex") {
                throw new Error("clear quad shader failed");
            }
            return CreateShaderModule();
        });

        await expect(WebGPUEngine.CreateAsync(document.createElement("canvas"))).rejects.toThrow("clear quad shader failed");

        expect(device.destroy).toHaveBeenCalledOnce();
        expect(EngineStore.Instances).toHaveLength(0);
    });

    it("propagates multiview viewCount to clearQuad render bundle encoders and pipeline cache", async () => {
        const device = MockWebGPU();
        const createRenderBundleEncoder = vi.fn(() => ({
            setPipeline: vi.fn(),
            setBindGroup: vi.fn(),
            draw: vi.fn(),
            finish: vi.fn(() => ({})),
        }));
        const createBindGroup = vi.fn(() => ({}));
        const createBindGroupLayout = vi.fn(() => ({}));
        const createPipelineLayout = vi.fn(() => ({}));
        Object.assign(device, { createRenderBundleEncoder, createBindGroup, createBindGroupLayout, createPipelineLayout });
        const engine = CreateEngineWithoutSwapChain();
        await engine.initAsync();

        const clearQuad = (engine as any)._clearQuad;
        clearQuad.setColorFormat("rgba8unorm");
        clearQuad.setDepthStencilFormat("depth24plus-stencil8");
        clearQuad.setViewCount(1);
        const monoBundle = clearQuad.clear(null, { r: 0, g: 0, b: 0, a: 1 }, true, false, 4);
        clearQuad.setViewCount(2);
        const stereoBundle = clearQuad.clear(null, { r: 0, g: 0, b: 0, a: 1 }, true, false, 4);
        const stereoBundle1x = clearQuad.clear(null, { r: 0, g: 0, b: 0, a: 1 }, true, false, 1);

        expect(monoBundle).not.toBe(stereoBundle);
        expect(stereoBundle).not.toBe(stereoBundle1x);
        expect(createRenderBundleEncoder).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({ colorFormats: ["rgba8unorm"], depthStencilFormat: "depth24plus-stencil8", sampleCount: 4 })
        );
        expect((createRenderBundleEncoder.mock.calls[0][0] as any).viewCount).toBeUndefined();
        expect(createRenderBundleEncoder).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ colorFormats: ["rgba8unorm"], depthStencilFormat: "depth24plus-stencil8", sampleCount: 4, viewCount: 2 })
        );
        expect(createRenderBundleEncoder).toHaveBeenNthCalledWith(
            3,
            expect.objectContaining({ colorFormats: ["rgba8unorm"], depthStencilFormat: "depth24plus-stencil8", sampleCount: 1, viewCount: 2 })
        );
        expect(device.createRenderPipeline).toHaveBeenCalledWith(expect.objectContaining({ viewCount: 2 }));
    });
});
