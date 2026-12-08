# Babylon.js 9.38.1 — Shadow / Light API（自已安裝的型別定義讀取，非記憶）

來源：`node_modules/@babylonjs/core/<file>.d.ts`，產生於 2026-12-08T17:49:28.643Z（CI）。

## ShadowGenerator（Lights/Shadows/shadowGenerator.d.ts）

使用中 API：`bias` ✓、`normalBias` ✓、`filter` ✓、`filteringQuality` ✓、`usePercentageCloserFiltering` ✓、`useContactHardeningShadow` ✓、`contactHardeningLightSizeUVRatio` ✓、`getShadowMap` ✓、`addShadowCaster` ✓、`dispose` ✓、`QUALITY_LOW` ✓、`QUALITY_MEDIUM` ✓、`QUALITY_HIGH` ✓、`FILTER_NONE` ✓、`FILTER_PCF` ✓、`FILTER_PCSS` ✓、`mapSize` ✓、`transparencyShadow` ✓、`frustumEdgeFalloff` ✓

相關成員（48）：`DEFAULT_ALPHA_CUTOFF` `FILTER_BLURCLOSEEXPONENTIALSHADOWMAP` `FILTER_BLUREXPONENTIALSHADOWMAP` `FILTER_CLOSEEXPONENTIALSHADOWMAP` `FILTER_EXPONENTIALSHADOWMAP` `FILTER_NONE` `FILTER_PCF` `FILTER_PCSS` `FILTER_POISSONSAMPLING` `QUALITY_HIGH` `QUALITY_LOW` `QUALITY_MEDIUM` `_CascadedShadowGeneratorParser` `addShadowCaster` `bias` `bindShadowLight` `blurBoxOffset` `blurKernel` `blurScale` `contactHardeningLightSizeUVRatio` `darkness` `depthScale` `enableSoftTransparentShadow` `filter` `filteringQuality` `frustumEdgeFalloff` `getDarkness` `getShadowMap` `getShadowMapForRendering` `normalBias` `onAfterShadowMapRenderMeshObservable` `onAfterShadowMapRenderObservable` `onBeforeShadowMapRenderMeshObservable` `onBeforeShadowMapRenderObservable` `recreateShadowMap` `removeShadowCaster` `setDarkness` `setTransparencyShadow` `transparencyShadow` `useBlurCloseExponentialShadowMap` `useBlurExponentialShadowMap` `useCloseExponentialShadowMap` `useContactHardeningShadow` `useExponentialShadowMap` `useKernelBlur` `useOpacityTextureForTransparentShadow` `usePercentageCloserFiltering` `usePoissonSampling`

## CascadedShadowGenerator（Lights/Shadows/cascadedShadowGenerator.d.ts；含 Lights/Shadows/cascadedShadowGenerator.pure.d.ts、Lights/Shadows/shadowGenerator.d.ts）

使用中 API：`numCascades` ✓、`lambda` ✓、`shadowMaxZ` ✓、`stabilizeCascades` ✓、`cascadeBlendPercentage` ✓、`depthClamp` ✓、`autoCalcDepthBounds` ✓、`splitFrustum` ✓、`IsSupported` ✓

相關成員（69）：`DEFAULT_ALPHA_CUTOFF` `DEFAULT_CASCADES_COUNT` `FILTER_BLURCLOSEEXPONENTIALSHADOWMAP` `FILTER_BLUREXPONENTIALSHADOWMAP` `FILTER_CLOSEEXPONENTIALSHADOWMAP` `FILTER_EXPONENTIALSHADOWMAP` `FILTER_NONE` `FILTER_PCF` `FILTER_PCSS` `FILTER_POISSONSAMPLING` `MAX_CASCADES_COUNT` `MIN_CASCADES_COUNT` `QUALITY_HIGH` `QUALITY_LOW` `QUALITY_MEDIUM` `_CascadedShadowGeneratorParser` `addShadowCaster` `autoCalcDepthBounds` `autoCalcDepthBoundsRefreshRate` `bias` `bindShadowLight` `blurBoxOffset` `blurKernel` `blurScale` `cascadeBlendPercentage` `contactHardeningLightSizeUVRatio` `darkness` `depthClamp` `depthScale` `enableSoftTransparentShadow` `filter` `filteringQuality` `freezeShadowCastersBoundingInfo` `frustumEdgeFalloff` `getCascadeMaxExtents` `getCascadeMinExtents` `getCascadeProjectionMatrix` `getCascadeTransformMatrix` `getCascadeViewMatrix` `getDarkness` `getShadowMap` `getShadowMapForRendering` `lambda` `normalBias` `numCascades` `onAfterShadowMapRenderMeshObservable` `onAfterShadowMapRenderObservable` `onBeforeShadowMapRenderMeshObservable` `onBeforeShadowMapRenderObservable` `penumbraDarkness` `recreateShadowMap` `removeShadowCaster` `setDarkness` `setDepthRenderer` `setTransparencyShadow` `shadowCastersBoundingInfo` `shadowMaxZ` `splitFrustum` `stabilizeCascades` `transparencyShadow` `useBlurCloseExponentialShadowMap` `useBlurExponentialShadowMap` `useCloseExponentialShadowMap` `useContactHardeningShadow` `useExponentialShadowMap` `useKernelBlur` `useOpacityTextureForTransparentShadow` `usePercentageCloserFiltering` `usePoissonSampling`

## DirectionalLight（Lights/directionalLight.d.ts；含 Lights/directionalLight.pure.d.ts、Lights/shadowLight.d.ts、Lights/light.d.ts、node.d.ts）

使用中 API：`autoUpdateExtends` ✓、`autoCalcShadowZBounds` ✓、`shadowFrustumSize` ✓

相關成員（21）：`LIGHTMAP_SHADOWSONLY` `_currentViewDepth` `_shadowGenerators` `autoCalcShadowZBounds` `autoUpdateExtends` `getDepthMaxZ` `getDepthMinZ` `getDepthScale` `getShadowDirection` `getShadowGenerator` `getShadowGenerators` `orthoBottom` `orthoLeft` `orthoRight` `orthoTop` `setShadowProjectionMatrix` `shadowEnabled` `shadowFrustumSize` `shadowMaxZ` `shadowMinZ` `shadowOrthoScale`

## ShadowLight（Lights/shadowLight.d.ts；含 Lights/light.d.ts、node.d.ts）

使用中 API：`direction` ✓、`shadowMinZ` ✓、`shadowMaxZ` ✓

相關成員（13）：`LIGHTMAP_SHADOWSONLY` `_currentViewDepth` `_shadowGenerators` `getDepthMaxZ` `getDepthMinZ` `getDepthScale` `getShadowDirection` `getShadowGenerator` `getShadowGenerators` `setShadowProjectionMatrix` `shadowEnabled` `shadowMaxZ` `shadowMinZ`

## RenderTargetTexture（Materials/Textures/renderTargetTexture.d.ts；含 Materials/Textures/renderTargetTexture.types.d.ts、Materials/Textures/renderTargetTexture.pure.d.ts、Materials/Textures/texture.pure.d.ts、Materials/Textures/baseTexture.pure.d.ts、Materials/Textures/thinTexture.d.ts）

使用中 API：`renderList` ✓、`onBeforeRenderObservable` ✓、`onAfterRenderObservable` ✓、`refreshRate` ✓

相關成員（10）：`DEFAULT_ANISOTROPIC_FILTERING_LEVEL` `_prefiltered` `anisotropicFilteringLevel` `coordinatesMode` `createDepthStencilTexture` `depthStencilTexture` `getAlphaFromRGB` `hasAlpha` `lodLevelInAlpha` `setRenderingAutoClearDepthStencil`

## InternalTexture（Materials/Textures/internalTexture.d.ts；含 Materials/Textures/textureSampler.d.ts）

使用中 API：`is2DArray` ✓、`depth` ✓、`format` ✓、`type` ✓、`source` ✓、`isReady` ✓

相關成員（6）：`_cachedAnisotropicFilteringLevel` `_cachedCoordinatesMode` `_premulAlpha` `anisotropicFilteringLevel` `baseDepth` `depth`

## PBRMaterial（Materials/PBR/pbrMaterial.d.ts；含 Materials/PBR/pbrMaterial.pure.d.ts、Materials/PBR/pbrBaseMaterial.pure.d.ts）

使用中 API：`PBRMATERIAL_ALPHATEST` ✓、`alphaCutOff` ✓（宣告於 Materials/PBR/openpbrMaterial.pure.d.ts）、`useAlphaFromAlbedoTexture` ✓（宣告於 Materials/PBR/pbrMaterial.pure.d.ts）、`transparencyMode` ✓（宣告於 Materials/PBR/openpbrMaterial.pure.d.ts）

相關成員（23）：`PBRMATERIAL_ALPHABLEND` `PBRMATERIAL_ALPHATEST` `PBRMATERIAL_ALPHATESTANDBLEND` `_alphaCutOff` `_getAlphaTestFactor` `_parallaxScaleBias` `_useAlphaFresnel` `_useAlphaFromAlbedoTexture` `_useLightmapAsShadowmap` `_useLinearAlphaFresnel` `_useMicroSurfaceFromReflectivityMapAlpha` `_useRadianceOverAlpha` `_useRoughnessFromMetallicTextureAlpha` `_useSpecularOverAlpha` `alphaCutOff` `getAlphaTestTexture` `linkRefractionWithTransparency` `needAlphaBlending` `needAlphaTesting` `realTimeFiltering` `realTimeFilteringQuality` `transparencyMode` `useAlphaFromAlbedoTexture`

## Constants（Engines/constants.d.ts）

使用中 API：`TEXTUREFORMAT_DEPTH16` ✓、`TEXTUREFORMAT_DEPTH24` ✓、`TEXTUREFORMAT_DEPTH32_FLOAT` ✓、`TEXTUREFORMAT_DEPTH24_STENCIL8` ✓、`TEXTUREFORMAT_RED` ✓、`TEXTUREFORMAT_RGBA` ✓、`TEXTURETYPE_FLOAT` ✓、`TEXTURETYPE_HALF_FLOAT` ✓、`TEXTURETYPE_UNSIGNED_BYTE` ✓

數值：TEXTUREFORMAT_DEPTH16 = 15；TEXTUREFORMAT_DEPTH24 = 16；TEXTUREFORMAT_DEPTH32_FLOAT = 14；TEXTUREFORMAT_DEPTH24_STENCIL8 = 13；TEXTUREFORMAT_RED = 6；TEXTUREFORMAT_RGBA = 5；TEXTURETYPE_FLOAT = 1；TEXTURETYPE_HALF_FLOAT = 2；TEXTURETYPE_UNSIGNED_BYTE = 0

## ImageProcessingConfiguration（Materials/imageProcessingConfiguration.d.ts；含 Materials/imageProcessingConfiguration.pure.d.ts、Materials/imageProcessingConfiguration.types.d.ts）

使用中 API：`toneMappingEnabled` ✓、`toneMappingType` ✓、`exposure` ✓、`contrast` ✓、`colorCurves` ✓、`colorCurvesEnabled` ✓、`vignetteEnabled` ✓、`vignetteWeight` ✓、`vignetteStretch` ✓、`vignetteCameraFov` ✓、`TONEMAPPING_STANDARD` ✓、`TONEMAPPING_ACES` ✓、`TONEMAPPING_KHR_PBR_NEUTRAL` ✓

相關成員（1）：`colorGradingWithGreenDepth`

## ColorCurves（Materials/colorCurves.d.ts；含 Materials/colorCurves.pure.d.ts、Materials/colorCurves.types.d.ts）

使用中 API：`globalHue` ✓、`globalDensity` ✓、`globalSaturation` ✓、`globalExposure` ✓、`highlightsHue` ✓、`highlightsDensity` ✓、`highlightsSaturation` ✓、`highlightsExposure` ✓、`midtonesHue` ✓、`midtonesDensity` ✓、`midtonesSaturation` ✓、`midtonesExposure` ✓、`shadowsHue` ✓、`shadowsDensity` ✓、`shadowsSaturation` ✓、`shadowsExposure` ✓

相關成員（4）：`shadowsDensity` `shadowsExposure` `shadowsHue` `shadowsSaturation`

## DefaultRenderingPipeline（PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.d.ts；含 PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.pure.d.ts、PostProcesses/RenderPipeline/postProcessRenderPipeline.d.ts、PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.types.d.ts）

使用中 API：`bloomEnabled` ✓、`bloomThreshold` ✓、`bloomWeight` ✓、`bloomKernel` ✓、`bloomScale` ✓、`fxaaEnabled` ✓、`imageProcessingEnabled` ✓、`dispose` ✓

相關成員（3）：`depthOfField` `depthOfFieldBlurLevel` `depthOfFieldEnabled`

## 結果

所有使用中的 API 均存在於已安裝版本。
