// Samplers
varying vUV: vec2f;
var multiviewSamplerSampler: sampler;
var multiviewSampler: texture_2d_array<f32>;

uniform imageIndex: i32;

#define CUSTOM_FRAGMENT_DEFINITIONS

@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
    fragmentOutputs.color = textureSample(multiviewSampler, multiviewSamplerSampler, input.vUV, uniforms.imageIndex);
}
