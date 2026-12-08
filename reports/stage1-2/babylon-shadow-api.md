# Babylon.js 9.38.1 — Shadow / Light API（自已安裝的型別定義讀取，非記憶）

來源：`node_modules/@babylonjs/core/<file>.d.ts`，產生於 2026-12-08T11:20:22.805Z（CI）。

## ShadowGenerator（Lights/Shadows/shadowGenerator.d.ts）

使用中 API：`bias` ✓、`normalBias` ✓、`filter` ✓、`filteringQuality` ✓、`usePercentageCloserFiltering` ✓、`useContactHardeningShadow` ✓、`contactHardeningLightSizeUVRatio` ✓、`getShadowMap` ✓、`addShadowCaster` ✓、`dispose` ✓、`QUALITY_LOW` ✓、`QUALITY_MEDIUM` ✓、`QUALITY_HIGH` ✓、`FILTER_NONE` ✓、`FILTER_PCF` ✓、`FILTER_PCSS` ✓、`mapSize` ✓、`transparencyShadow` ✓、`frustumEdgeFalloff` ✓

相關成員（48）：`DEFAULT_ALPHA_CUTOFF` `FILTER_BLURCLOSEEXPONENTIALSHADOWMAP` `FILTER_BLUREXPONENTIALSHADOWMAP` `FILTER_CLOSEEXPONENTIALSHADOWMAP` `FILTER_EXPONENTIALSHADOWMAP` `FILTER_NONE` `FILTER_PCF` `FILTER_PCSS` `FILTER_POISSONSAMPLING` `QUALITY_HIGH` `QUALITY_LOW` `QUALITY_MEDIUM` `_CascadedShadowGeneratorParser` `addShadowCaster` `bias` `bindShadowLight` `blurBoxOffset` `blurKernel` `blurScale` `contactHardeningLightSizeUVRatio` `darkness` `depthScale` `enableSoftTransparentShadow` `filter` `filteringQuality` `frustumEdgeFalloff` `getDarkness` `getShadowMap` `getShadowMapForRendering` `normalBias` `onAfterShadowMapRenderMeshObservable` `onAfterShadowMapRenderObservable` `onBeforeShadowMapRenderMeshObservable` `onBeforeShadowMapRenderObservable` `recreateShadowMap` `removeShadowCaster` `setDarkness` `setTransparencyShadow` `transparencyShadow` `useBlurCloseExponentialShadowMap` `useBlurExponentialShadowMap` `useCloseExponentialShadowMap` `useContactHardeningShadow` `useExponentialShadowMap` `useKernelBlur` `useOpacityTextureForTransparentShadow` `usePercentageCloserFiltering` `usePoissonSampling`

## CascadedShadowGenerator（Lights/Shadows/cascadedShadowGenerator.d.ts）

使用中 API：`numCascades` ✗ 不存在、`lambda` ✗ 不存在、`shadowMaxZ` ✗ 不存在、`stabilizeCascades` ✗ 不存在、`cascadeBlendPercentage` ✗ 不存在、`depthClamp` ✗ 不存在、`autoCalcDepthBounds` ✗ 不存在、`splitFrustum` ✗ 不存在、`IsSupported` ✗ 不存在

相關成員（0）：

## DirectionalLight（Lights/directionalLight.d.ts）

使用中 API：`autoUpdateExtends` ✗ 不存在、`autoCalcShadowZBounds` ✗ 不存在、`shadowFrustumSize` ✗ 不存在

相關成員（0）：

## ShadowLight（Lights/shadowLight.d.ts）

使用中 API：`direction` ✓、`shadowMinZ` ✓、`shadowMaxZ` ✓

相關成員（7）：`getDepthMaxZ` `getDepthMinZ` `getDepthScale` `getShadowDirection` `setShadowProjectionMatrix` `shadowMaxZ` `shadowMinZ`

## RenderTargetTexture（Materials/Textures/renderTargetTexture.d.ts）

使用中 API：`renderList` ✗ 不存在、`onBeforeRenderObservable` ✗ 不存在、`onAfterRenderObservable` ✗ 不存在、`refreshRate` ✗ 不存在

相關成員（0）：

## InternalTexture（Materials/Textures/internalTexture.d.ts）

使用中 API：`is2DArray` ✓、`depth` ✓、`format` ✓、`type` ✓、`source` ✓、`isReady` ✓

相關成員（7）：`CubePrefiltered` `Depth` `DepthStencil` `_cachedCoordinatesMode` `_premulAlpha` `baseDepth` `depth`

## PBRMaterial（Materials/PBR/pbrMaterial.d.ts）

使用中 API：`PBRMATERIAL_ALPHATEST` ✗ 不存在、`alphaCutOff` ✗ 不存在、`useAlphaFromAlbedoTexture` ✗ 不存在、`transparencyMode` ✗ 不存在

相關成員（0）：

## Constants（Engines/constants.d.ts）

使用中 API：`TEXTUREFORMAT_DEPTH16` ✓、`TEXTUREFORMAT_DEPTH24` ✓、`TEXTUREFORMAT_DEPTH32_FLOAT` ✓、`TEXTUREFORMAT_DEPTH24_STENCIL8` ✓、`TEXTUREFORMAT_RED` ✓、`TEXTUREFORMAT_RGBA` ✓、`TEXTURETYPE_FLOAT` ✓、`TEXTURETYPE_HALF_FLOAT` ✓、`TEXTURETYPE_UNSIGNED_BYTE` ✓

數值：TEXTUREFORMAT_DEPTH16 = 15；TEXTUREFORMAT_DEPTH24 = 16；TEXTUREFORMAT_DEPTH32_FLOAT = 14；TEXTUREFORMAT_DEPTH24_STENCIL8 = 13；TEXTUREFORMAT_RED = 6；TEXTUREFORMAT_RGBA = 5；TEXTURETYPE_FLOAT = 1；TEXTURETYPE_HALF_FLOAT = 2；TEXTURETYPE_UNSIGNED_BYTE = 0

## 結果

**缺少：** CascadedShadowGenerator.numCascades, CascadedShadowGenerator.lambda, CascadedShadowGenerator.shadowMaxZ, CascadedShadowGenerator.stabilizeCascades, CascadedShadowGenerator.cascadeBlendPercentage, CascadedShadowGenerator.depthClamp, CascadedShadowGenerator.autoCalcDepthBounds, CascadedShadowGenerator.splitFrustum, CascadedShadowGenerator.IsSupported, DirectionalLight.autoUpdateExtends, DirectionalLight.autoCalcShadowZBounds, DirectionalLight.shadowFrustumSize, RenderTargetTexture.renderList, RenderTargetTexture.onBeforeRenderObservable, RenderTargetTexture.onAfterRenderObservable, RenderTargetTexture.refreshRate, PBRMaterial.PBRMATERIAL_ALPHATEST, PBRMaterial.alphaCutOff, PBRMaterial.useAlphaFromAlbedoTexture, PBRMaterial.transparencyMode
