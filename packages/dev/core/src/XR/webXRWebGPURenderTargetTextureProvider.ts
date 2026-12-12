import { Constants } from "../Engines/constants";
import { type WebGPUEngine } from "../Engines/webgpuEngine";
import { type WebGPURenderTargetWrapper } from "../Engines/WebGPU/webgpuRenderTargetWrapper";
import { type InternalTexture } from "../Materials/Textures/internalTexture";
import { type RenderTargetTexture, type RenderTargetTextureOptions } from "../Materials/Textures/renderTargetTexture.pure";
import { type ObjectRenderer } from "../Rendering/objectRenderer";
import { Color4 } from "../Maths/math.color.pure";
import { type Nullable } from "../types";
import { WebXRLayerRenderTargetTexture } from "./webXRLayerRenderTargetTexture";
import { type WebXRLayerType, type WebXRLayerWrapper, type WebXRSupportedLayerType } from "./webXRLayerWrapper";
import { WebXRLayerRenderTargetTextureProvider } from "./webXRRenderTargetTextureProvider";
import { type WebXRSessionManager } from "./webXRSessionManager";

/**
 * Maps a WebGPU depth/stencil {@link GPUTextureFormat} to the matching Babylon `TEXTUREFORMAT_*` constant.
 *
 * The engine reads `InternalTexture.format` (a Babylon constant) when it builds the render pass depth
 * attachment for a render target, so a depth texture wrapped from an external `GPUTexture` must carry the
 * correct Babylon format or the depth attachment pipeline format will not match the sub-image's texture.
 * @param format the WebGPU depth/stencil format requested when the layer was created
 * @returns the matching Babylon texture format constant
 */
function GetBabylonDepthFormat(format: GPUTextureFormat): number {
    switch (format) {
        case "depth16unorm":
            return Constants.TEXTUREFORMAT_DEPTH16;
        case "depth24plus":
            return Constants.TEXTUREFORMAT_DEPTH24;
        case "depth24plus-stencil8":
            return Constants.TEXTUREFORMAT_DEPTH24_STENCIL8;
        case "depth32float":
            return Constants.TEXTUREFORMAT_DEPTH32_FLOAT;
        case "depth32float-stencil8":
            return Constants.TEXTUREFORMAT_DEPTH32FLOAT_STENCIL8;
        case "stencil8":
            return Constants.TEXTUREFORMAT_STENCIL8;
        default:
            // Fall back to a combined depth/stencil format, which is the projection layer default.
            return Constants.TEXTUREFORMAT_DEPTH24_STENCIL8;
    }
}

/**
 * Provides render target textures for WebGPU-backed XR layers. Owns all WebGPU-specific texture wrapping
 * (via {@link WebGPUEngine.wrapWebGPUTexture} / {@link WebGPUEngine.updateWrappedWebGPUTexture}) so the base
 * provider can stay graphics-API-agnostic. Mirrors {@link WebXRWebGLRenderTargetTextureProvider} for the
 * WebGPU (XRGPUBinding) backend.
 * @internal
 */
export abstract class WebXRWebGPURenderTargetTextureProvider<
    LayerTypeT extends WebXRSupportedLayerType = WebXRLayerType,
> extends WebXRLayerRenderTargetTextureProvider<LayerTypeT> {
    private readonly _transparentClearColor = new Color4(0, 0, 0, 0);
    private _lastEyeClearFrame = -1;
    private _lastEyeClearTarget: Nullable<WebXRLayerRenderTargetTexture> = null;
    private _lastEyeClearSlice = 0;
    private _lastEyeClearColor: Nullable<GPUTexture> = null;
    private _lastEyeClearDepth: Nullable<GPUTexture> = null;

    constructor(
        protected readonly _xrSessionManager: WebXRSessionManager,
        layerWrapper: WebXRLayerWrapper<LayerTypeT>
    ) {
        super(_xrSessionManager.scene, layerWrapper);
    }

    private get _webgpuEngine(): WebGPUEngine {
        return this._engine as WebGPUEngine;
    }

    private _wrapColorTexture(texture: GPUTexture, multiview = false): InternalTexture {
        const internal = this._webgpuEngine.wrapWebGPUTexture(texture, false);
        const effectiveMultiview = multiview && (texture.depthOrArrayLayers === undefined || texture.depthOrArrayLayers >= 2);
        internal.samples = texture.sampleCount;
        internal.is2DArray = effectiveMultiview || texture.depthOrArrayLayers > 1;
        internal.depth = effectiveMultiview ? Math.max(2, texture.depthOrArrayLayers || 2) : texture.depthOrArrayLayers;
        internal.isMultiview = effectiveMultiview;
        return internal;
    }

    private _wrapDepthTexture(texture: GPUTexture, depthStencilFormat: GPUTextureFormat, multiview = false): InternalTexture {
        const internalTexture = this._wrapColorTexture(texture, multiview);
        internalTexture.isMultiview = false;
        // The engine derives the color attachment format automatically from the wrapped hardware texture,
        // but the depth attachment format is read from the Babylon InternalTexture.format, which
        // wrapWebGPUTexture does not set. Assign it here from the format the layer was created with.
        internalTexture.format = GetBabylonDepthFormat(depthStencilFormat);
        return internalTexture;
    }

    /**
     * Builds the render target shell as a {@link WebXRLayerRenderTargetTexture} for both single-view and
     * multiview WebGPU projection layers.
     * @param width the width of the render target
     * @param height the height of the render target
     * @param multiview whether the render target should be a multiview render target
     * @param options optional single-view shell initialization options
     * @returns the created (but not yet registered) render target texture
     */
    protected override _createRenderTargetTextureShell(width: number, height: number, multiview: boolean, options?: RenderTargetTextureOptions): RenderTargetTexture {
        const renderTargetTexture = new WebXRLayerRenderTargetTexture("XR renderTargetTexture", multiview ? { width, height, layers: 2 } : { width, height }, this._scene, options);
        renderTargetTexture.isMultiview = multiview;
        renderTargetTexture.renderTarget!._samples = renderTargetTexture.samples;
        // the XR compositor reads it, not a material
        renderTargetTexture._usedOnlyAsCameraOutput = true;
        // The projection-layer texture is presented directly by the XR compositor (top-left origin, never
        // re-sampled by Babylon), so opt this target out of the engine's render-target Y-flip / winding
        // compensation and render it upright, matching the WebXR/WebGPU spec's plain render pass.
        (renderTargetTexture.renderTarget as WebGPURenderTargetWrapper)._disableEngineYFlip = true;
        return renderTargetTexture;
    }

    /**
     * Wraps the sub-image's color (and optional depth/stencil) GPUTextures and builds a new render target
     * texture around them. Use this on first creation and whenever the sub-image texture size changes.
     * @param width the width of the render target
     * @param height the height of the render target
     * @param colorTexture the sub-image color GPUTexture
     * @param depthStencilTexture the sub-image depth/stencil GPUTexture, if any
     * @param depthStencilFormat the WebGPU depth/stencil format the layer was created with, if depth is provided
     * @param multiview whether the render target should be a multiview render target
     * @param existingObjectRenderer caller-owned per-eye context, if draws were prepared before presentation
     * @returns the created render target texture
     */
    private _resolveProjectionSampleCount(colorTexture: GPUTexture, multiview: boolean): number {
        if (this.layerWrapper.layerType !== "XRProjectionLayer" || (colorTexture.sampleCount ?? 1) > 1) {
            return 1;
        }
        const caps = this._engine.getCaps();
        const maxSamples = caps.maxMSAASamples || 1;
        if (maxSamples <= 1) {
            return 1;
        }
        const webgpuEngine = this._webgpuEngine as unknown as { _mainPassSampleCount?: number; getCreationOptions?: () => { antialias?: boolean } };
        const desiredSamples =
            typeof webgpuEngine._mainPassSampleCount === "number"
                ? webgpuEngine._mainPassSampleCount
                : webgpuEngine.getCreationOptions?.()?.antialias
                  ? maxSamples
                  : 1;
        if (desiredSamples <= 1) {
            return 1;
        }
        if (multiview && !caps.multiviewMSAA) {
            return 1;
        }
        return Math.min(desiredSamples, maxSamples);
    }

    protected _createRenderTargetTextureFromGPUTextures(
        width: number,
        height: number,
        colorTexture: GPUTexture,
        depthStencilTexture: Nullable<GPUTexture>,
        depthStencilFormat: GPUTextureFormat | undefined,
        multiview: boolean,
        existingObjectRenderer?: ObjectRenderer
    ): WebXRLayerRenderTargetTexture {
        const color = this._wrapColorTexture(colorTexture, multiview);
        const depth = depthStencilTexture && depthStencilFormat ? this._wrapDepthTexture(depthStencilTexture, depthStencilFormat, multiview) : null;
        const samples = this._resolveProjectionSampleCount(colorTexture, multiview);
        const options: RenderTargetTextureOptions = { existingObjectRenderer, colorAttachment: color, generateDepthBuffer: !depth, samples };
        const renderTargetTexture = this._createRenderTargetTextureInternal(width, height, color, depth, multiview, options) as WebXRLayerRenderTargetTexture;
        this._attachPerEyeClearObserver(renderTargetTexture);
        return renderTargetTexture;
    }

    /**
     * Ensures this render target is cleared every frame, including for the right eye.
     *
     * `Scene._clearFrameBuffer` skips clearing the right rig camera's framebuffer (`!camera.isRightCamera`).
     * That is a valid optimization for WebGL2 stereo, where both eyes render into a single side-by-side
     * texture and the left eye's full clear already covers the whole texture. WebGPU projection layers give
     * each eye its OWN render target (a distinct array layer rendered in a separate render pass), so the
     * right eye's color and — critically — depth would never be cleared, leaving its depth test to reject
     * every fragment (a black right eye). The scene notifies `onClearObservable` regardless of
     * `camera.isRightCamera`, so this observer clears both eyes' targets. WebGL providers never attach it,
     * so the WebGL path is unchanged.
     *
     * Color is cleared at most once per ENGINE FRAME, not once per `Scene.render`. The distinction matters:
     * more than one scene can render the same XR camera within a single XR frame. `UtilityLayerRenderer`
     * (used by controller pointer selection and near interaction) renders a second scene through the same
     * rig cameras, and every `Scene.render` resets `RenderTargetTexture._cleared` for those cameras' targets
     * (`Scene._checkCameraRenderTarget`), so a `_cleared`-based guard is defeated and each eye is re-cleared
     * after it was drawn — presenting a clear-colored frame with the geometry gone. `AbstractEngine.frameId`
     * only advances in `endFrame`, once per XR frame, so unlike `_cleared` it cannot be reset by another
     * scene rendering the same camera.
     *
     * In immersive AR, color is cleared to transparent when `WebXRExperienceHelper` disables
     * `Scene.autoClear`. WebGL XR framebuffers are cleared to transparent by the user agent, but WebGPU render
     * passes require the application to request that clear explicitly. Skipping it leaves pixels from prior
     * frames in passthrough regions, producing trails behind moving objects.
     *
     * The scene rendering each pass decides whether to clear or load depth and stencil.
     * @param renderTargetTexture the per-eye render target to clear each frame
     */
    private _attachPerEyeClearObserver(renderTargetTexture: WebXRLayerRenderTargetTexture): void {
        let lastColorClearedFrameId = -1;
        const observer = renderTargetTexture.onClearObservable.add((engine, state) => {
            // Honor skipInitialClear so this observer preserves the default clear semantics it replaces.
            if (renderTargetTexture.skipInitialClear) {
                return;
            }
            const scene = renderTargetTexture.getScene();
            const isImmersiveAR = this._xrSessionManager.sessionMode === "immersive-ar";
            // Honor the scene's independent color and depth/stencil clear flags. Immersive AR is the color exception: the experience
            // helper disables autoClear because WebGL XR is cleared by the user agent, while WebGPU is not.
            let clearColor = engine.frameId !== lastColorClearedFrameId && ((scene?.autoClear ?? true) || isImmersiveAR);
            const color = isImmersiveAR && scene && !scene.autoClear ? this._transparentClearColor : (renderTargetTexture.clearColor ?? scene?.clearColor ?? null);
            const renderingScene = state.target ?? scene;
            let clearDepthStencil = renderingScene?.autoClearDepthAndStencil ?? true;
            const wrapper = renderTargetTexture.renderTarget;
            const colorImage = wrapper?.texture?._hardwareTexture?.underlyingResource;
            const depthImage = wrapper?.depthStencilTexture?._hardwareTexture?.underlyingResource;
            const slice = renderTargetTexture.layerIndex;
            if (this._lastEyeClearFrame === engine.frameId && this._lastEyeClearTarget !== renderTargetTexture && this._lastEyeClearSlice === slice) {
                clearColor &&= !colorImage || colorImage !== this._lastEyeClearColor;
                clearDepthStencil &&= !depthImage || depthImage !== this._lastEyeClearDepth;
            }
            if (clearColor || clearDepthStencil) {
                // the scene may issue it after the camera's render targets
                if (renderingScene) {
                    renderingScene._clearCameraTarget(color, clearColor, clearDepthStencil, clearDepthStencil);
                } else {
                    engine.clear(color, clearColor, clearDepthStencil, clearDepthStencil);
                }
                this._lastEyeClearFrame = engine.frameId;
                this._lastEyeClearTarget = renderTargetTexture;
                this._lastEyeClearSlice = slice;
                this._lastEyeClearColor = clearColor ? (colorImage ?? null) : null;
                this._lastEyeClearDepth = clearDepthStencil ? (depthImage ?? null) : null;
            }
            if (clearColor) {
                lastColorClearedFrameId = engine.frameId;
            }
            // Kept in sync so anything else reading the flag still sees this target as cleared this frame.
            renderTargetTexture._cleared = true;
        });
        // clears the eye's target only
        this._scene._observersDrawingIntoCameraTarget.set(observer, () => false);
    }

    /**
     * Repoints the wrapped color/depth textures of an existing render target at the current frame's
     * GPUTextures, preserving the RenderTargetTexture / InternalTexture identity held by the XR camera's
     * `outputRenderTarget`. The sub-image textures are only valid for the current frame and may rotate from
     * a compositor pool, so this must run every frame. The new GPUTextures must have the same dimensions as
     * the wrapped ones (guaranteed by the caller's size-change branch, which rebuilds instead).
     * @param renderTargetTexture the render target whose wrapped textures should be repointed
     * @param colorTexture the current frame's color GPUTexture
     * @param depthStencilTexture the current frame's depth/stencil GPUTexture, if any
     */
    protected _updateRenderTargetTextureFromGPUTextures(renderTargetTexture: RenderTargetTexture, colorTexture: GPUTexture, depthStencilTexture: Nullable<GPUTexture>): void {
        const color = renderTargetTexture._texture;
        if (color && color._hardwareTexture?.underlyingResource !== colorTexture) {
            this._webgpuEngine.updateWrappedWebGPUTexture(color, colorTexture);
        }
        const depth = renderTargetTexture.renderTarget?._depthStencilTexture;
        if (depth && depthStencilTexture && depth._hardwareTexture?.underlyingResource !== depthStencilTexture) {
            this._webgpuEngine.updateWrappedWebGPUTexture(depth, depthStencilTexture);
        }
    }
}
