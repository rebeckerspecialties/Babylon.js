// Samplers
varying vUV: vec2f;
#ifdef MULTIVIEW
flat varying vEyeLayer: u32;
#endif
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
#ifdef EMISSIVE
    var textureSampler2Sampler: sampler;
    var textureSampler2: texture_2d<f32>;
#endif
#ifdef MULTIVIEW
    var textureSamplerRSampler: sampler;
    var textureSamplerR: texture_2d<f32>;
    #ifdef EMISSIVE
        var textureSampler2RSampler: sampler;
        var textureSampler2R: texture_2d<f32>;
    #endif
#endif

// Offset
uniform offset: f32;


#define CUSTOM_FRAGMENT_DEFINITIONS

@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {

#define CUSTOM_FRAGMENT_MAIN_BEGIN

    #ifdef MULTIVIEW
        var baseColor: vec4f;
        if (input.vEyeLayer == 0u) {
            baseColor = textureSampleLevel(textureSampler, textureSamplerSampler, input.vUV, 0.0);
            #ifdef EMISSIVE
                baseColor += textureSampleLevel(textureSampler2, textureSampler2Sampler, input.vUV, 0.0);
                baseColor *= uniforms.offset;
            #endif
        } else {
            baseColor = textureSampleLevel(textureSamplerR, textureSamplerRSampler, input.vUV, 0.0);
            #ifdef EMISSIVE
                baseColor += textureSampleLevel(textureSampler2R, textureSampler2RSampler, input.vUV, 0.0);
                baseColor *= uniforms.offset;
            #endif
        }
        #ifndef EMISSIVE
            baseColor = vec4f(baseColor.rgb, abs(uniforms.offset - baseColor.a));

            #ifdef STROKE
                var alpha: f32 = smoothstep(.0, .1, baseColor.a);
                baseColor = vec4f(baseColor.rgb * alpha, alpha);
            #endif
        #endif
    #else
        var baseColor: vec4f = textureSample(textureSampler, textureSamplerSampler, input.vUV);

        #ifdef EMISSIVE
            baseColor += textureSample(textureSampler2, textureSampler2Sampler, input.vUV);
            baseColor *= uniforms.offset;
        #else
            baseColor = vec4f(baseColor.rgb, abs(uniforms.offset - baseColor.a));

            #ifdef STROKE
                var alpha: f32 = smoothstep(.0, .1, baseColor.a);
                baseColor = vec4f(baseColor.rgb * alpha, alpha);
            #endif
        #endif
    #endif

    #if LDR
        baseColor = clamp(baseColor, vec4f(0.), vec4f(1.0));
    #endif

    #ifdef DISCARD_ZERO_GLOW
        let glowContrib = abs(baseColor.rgb) * abs(baseColor.a);
        if (max(glowContrib.r, max(glowContrib.g, glowContrib.b)) < 1e-5) {
            discard;
        }
    #endif

    fragmentOutputs.color = baseColor;

#define CUSTOM_FRAGMENT_MAIN_END
}
