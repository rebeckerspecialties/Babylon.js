// Draws both eyes at once (multiview): each view reads the layer of its eye
attribute position: vec2<f32>;

varying vUV: vec2<f32>;
flat varying vEyeLayer: u32;

const madd = vec2<f32>(0.5, 0.5);

@vertex
fn main(input: VertexInputs) -> FragmentInputs {
    vertexOutputs.vEyeLayer = vertexInputs.viewIndex;
    vertexOutputs.vUV = vertexInputs.position * madd + madd;
    vertexOutputs.position = vec4<f32>(vertexInputs.position, 0.0, 1.0);
}
