// Attributes
attribute position: vec2f;

// Output
varying vUV: vec2f;
#ifdef MULTIVIEW
flat varying vEyeLayer: u32;
#endif

#define CUSTOM_VERTEX_DEFINITIONS

@vertex
fn main(input : VertexInputs) -> FragmentInputs {
	const madd: vec2f =  vec2f(0.5, 0.5);

#define CUSTOM_VERTEX_MAIN_BEGIN

	vertexOutputs.vUV = vertexInputs.position * madd + madd;
#ifdef MULTIVIEW
	vertexOutputs.vEyeLayer = vertexInputs.viewIndex;
#endif
	vertexOutputs.position =  vec4f(vertexInputs.position, 0.0, 1.0);

#define CUSTOM_VERTEX_MAIN_END
}