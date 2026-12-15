varying vUV: vec2<f32>;
flat varying vEyeLayer: u32;

// the view of each eye, in a layer
var eyesSamplerSampler: sampler;
var eyesSampler: texture_2d_array<f32>;

@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
    fragmentOutputs.color = textureSample(eyesSampler, eyesSamplerSampler, input.vUV, i32(input.vEyeLayer));
}
