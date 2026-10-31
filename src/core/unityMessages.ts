/** Unity "magic" methods (messages) that Unity calls by name via reflection. */

export interface UnityMessage {
  name: string;
  parameters?: string;
  returnType?: string;
  /** Can be declared as `IEnumerator` coroutine. */
  coroutine?: boolean;
  isStatic?: boolean;
  description: string;
}

/** Full name of the Unity base class -> messages it receives. */
export const UNITY_MESSAGES: Record<string, UnityMessage[]> = {
  'UnityEngine.MonoBehaviour': [
    { name: 'Awake', description: 'Called when the script instance is being loaded.' },
    { name: 'Start', coroutine: true, description: 'Called on the frame when the script is enabled, just before any Update method is called the first time.' },
    { name: 'Update', description: 'Called every frame, if the MonoBehaviour is enabled.' },
    { name: 'FixedUpdate', description: 'Frame-rate independent update for physics calculations.' },
    { name: 'LateUpdate', description: 'Called every frame after all Update functions have been called.' },
    { name: 'OnEnable', description: 'Called when the object becomes enabled and active.' },
    { name: 'OnDisable', description: 'Called when the behaviour becomes disabled.' },
    { name: 'OnDestroy', description: 'Called when the MonoBehaviour will be destroyed.' },
    { name: 'OnValidate', description: 'Editor-only: called when the script is loaded or a value changes in the Inspector.' },
    { name: 'Reset', description: 'Editor-only: called when the user hits Reset in the Inspector context menu or adds the component.' },
    { name: 'OnApplicationFocus', parameters: 'bool hasFocus', description: 'Sent to all GameObjects when the player gets or loses focus.' },
    { name: 'OnApplicationPause', parameters: 'bool pauseStatus', description: 'Sent to all GameObjects when the application pauses.' },
    { name: 'OnApplicationQuit', description: 'Sent to all GameObjects before the application quits.' },
    { name: 'OnCollisionEnter', parameters: 'Collision collision', coroutine: true, description: 'Called when this collider/rigidbody has begun touching another rigidbody/collider.' },
    { name: 'OnCollisionStay', parameters: 'Collision collision', description: 'Called once per frame for every Collider or Rigidbody that touches another.' },
    { name: 'OnCollisionExit', parameters: 'Collision other', coroutine: true, description: 'Called when this collider/rigidbody has stopped touching another rigidbody/collider.' },
    { name: 'OnCollisionEnter2D', parameters: 'Collision2D other', coroutine: true, description: 'Sent when an incoming collider makes contact with this object\'s collider (2D physics only).' },
    { name: 'OnCollisionStay2D', parameters: 'Collision2D other', description: 'Sent each frame where a collider on another object is touching this object\'s collider (2D physics only).' },
    { name: 'OnCollisionExit2D', parameters: 'Collision2D other', coroutine: true, description: 'Sent when a collider on another object stops touching this object\'s collider (2D physics only).' },
    { name: 'OnTriggerEnter', parameters: 'Collider other', coroutine: true, description: 'Called when a Collider enters the trigger.' },
    { name: 'OnTriggerStay', parameters: 'Collider other', description: 'Called once per physics update for every Collider that is touching the trigger.' },
    { name: 'OnTriggerExit', parameters: 'Collider other', coroutine: true, description: 'Called when a Collider has stopped touching the trigger.' },
    { name: 'OnTriggerEnter2D', parameters: 'Collider2D other', coroutine: true, description: 'Sent when another object enters a trigger collider attached to this object (2D physics only).' },
    { name: 'OnTriggerStay2D', parameters: 'Collider2D other', description: 'Sent each frame where another object is within a trigger collider attached to this object (2D physics only).' },
    { name: 'OnTriggerExit2D', parameters: 'Collider2D other', coroutine: true, description: 'Sent when another object leaves a trigger collider attached to this object (2D physics only).' },
    { name: 'OnControllerColliderHit', parameters: 'ControllerColliderHit hit', description: 'Called when the controller hits a collider while performing a Move.' },
    { name: 'OnJointBreak', parameters: 'float breakForce', description: 'Called when a joint attached to the same game object broke.' },
    { name: 'OnJointBreak2D', parameters: 'Joint2D brokenJoint', description: 'Called when a Joint2D attached to the same game object breaks.' },
    { name: 'OnParticleCollision', parameters: 'GameObject other', description: 'Called when a particle hits a Collider.' },
    { name: 'OnParticleTrigger', description: 'Called when any particles in a Particle System meet the conditions in the trigger module.' },
    { name: 'OnParticleSystemStopped', description: 'Called when all particles in the system have died, and no new particles will be born.' },
    { name: 'OnMouseDown', coroutine: true, description: 'Called when the user has pressed the mouse button while over the Collider.' },
    { name: 'OnMouseDrag', coroutine: true, description: 'Called when the user has clicked on a Collider and is still holding down the mouse.' },
    { name: 'OnMouseEnter', coroutine: true, description: 'Called when the mouse enters the Collider.' },
    { name: 'OnMouseExit', coroutine: true, description: 'Called when the mouse is not any longer over the Collider.' },
    { name: 'OnMouseOver', coroutine: true, description: 'Called every frame while the mouse is over the Collider.' },
    { name: 'OnMouseUp', coroutine: true, description: 'Called when the user has released the mouse button.' },
    { name: 'OnMouseUpAsButton', coroutine: true, description: 'Called only when the mouse is released over the same Collider as it was pressed.' },
    { name: 'OnBecameVisible', description: 'Called when the renderer became visible by any camera.' },
    { name: 'OnBecameInvisible', description: 'Called when the renderer is no longer visible by any camera.' },
    { name: 'OnWillRenderObject', description: 'Called for each camera if the object is visible and not a UI element.' },
    { name: 'OnPreCull', description: 'Called before the camera culls the scene (Built-in Render Pipeline).' },
    { name: 'OnPreRender', description: 'Called before the camera starts rendering the scene (Built-in Render Pipeline).' },
    { name: 'OnPostRender', description: 'Called after a camera finished rendering the scene (Built-in Render Pipeline).' },
    { name: 'OnRenderObject', description: 'Called after camera has rendered the scene.' },
    { name: 'OnRenderImage', parameters: 'RenderTexture source, RenderTexture destination', description: 'Called after all rendering is complete to render image (Built-in Render Pipeline).' },
    { name: 'OnDrawGizmos', description: 'Implement to draw gizmos that are also pickable and always drawn.' },
    { name: 'OnDrawGizmosSelected', description: 'Implement to draw gizmos only if the object is selected.' },
    { name: 'OnGUI', description: 'Called for rendering and handling IMGUI events.' },
    { name: 'OnAnimatorIK', parameters: 'int layerIndex', description: 'Callback for setting up animation IK (inverse kinematics).' },
    { name: 'OnAnimatorMove', description: 'Callback for processing animation movements for modifying root motion.' },
    { name: 'OnAudioFilterRead', parameters: 'float[] data, int channels', description: 'Allows to insert a custom filter into the audio DSP chain.' },
    { name: 'OnTransformChildrenChanged', description: 'Called when the list of children of the transform has changed.' },
    { name: 'OnTransformParentChanged', description: 'Called when the parent property of the transform has changed.' },
    { name: 'OnBeforeTransformParentChanged', description: 'Called before the parent property of the transform changes.' },
    { name: 'OnRectTransformDimensionsChange', description: 'Called when the dimensions of the RectTransform change.' },
    { name: 'OnCanvasGroupChanged', description: 'Called when the state of the parent CanvasGroup changes.' },
    { name: 'OnDidApplyAnimationProperties', description: 'Called after animation properties have been applied.' },
  ],
  'UnityEngine.ScriptableObject': [
    { name: 'Awake', description: 'Called when the ScriptableObject instance is created.' },
    { name: 'OnEnable', description: 'Called when the object is loaded.' },
    { name: 'OnDisable', description: 'Called when the scriptable object goes out of scope.' },
    { name: 'OnDestroy', description: 'Called when the scriptable object will be destroyed.' },
    { name: 'OnValidate', description: 'Editor-only: called when the script is loaded or a value changes in the Inspector.' },
    { name: 'Reset', description: 'Editor-only: resets to default values.' },
  ],
  'UnityEditor.Editor': [
    { name: 'OnSceneGUI', description: 'Enables the Editor to handle an event in the Scene view.' },
    { name: 'HasFrameBounds', returnType: 'bool', description: 'Validates whether custom bounds can be calculated for this Editor.' },
    { name: 'OnGetFrameBounds', returnType: 'Bounds', description: 'Gets custom bounds for the target of this editor.' },
  ],
  'UnityEditor.EditorWindow': [
    { name: 'CreateGUI', description: 'Called when the window\'s root VisualElement is ready to be populated (UI Toolkit).' },
    { name: 'OnGUI', description: 'Implement your own editor GUI here (IMGUI).' },
    { name: 'Update', description: 'Called multiple times per second on all visible windows.' },
    { name: 'OnFocus', description: 'Called when the window gets keyboard focus.' },
    { name: 'OnLostFocus', description: 'Called when the window loses keyboard focus.' },
    { name: 'OnHierarchyChange', description: 'Called whenever the scene hierarchy has changed.' },
    { name: 'OnProjectChange', description: 'Called whenever the project has changed.' },
    { name: 'OnSelectionChange', description: 'Called whenever the selection has changed.' },
    { name: 'OnInspectorUpdate', description: 'Called at 10 frames per second to give the inspector a chance to update.' },
    { name: 'OnBecameVisible', description: 'Called after the window has been added to a ContainerWindow.' },
    { name: 'OnBecameInvisible', description: 'Called after the window has been removed from a ContainerWindow.' },
  ],
  'UnityEditor.AssetPostprocessor': [
    { name: 'OnPreprocessAsset', description: 'Called before any asset is imported.' },
    { name: 'OnPreprocessTexture', description: 'Called before the texture importer is run.' },
    { name: 'OnPostprocessTexture', parameters: 'Texture2D texture', description: 'Called when a texture has completed importing.' },
    { name: 'OnPreprocessModel', description: 'Called before a model is imported.' },
    { name: 'OnPostprocessModel', parameters: 'GameObject g', description: 'Called when a model has completed importing.' },
    { name: 'OnPreprocessAudio', description: 'Called before an audio clip is imported.' },
    { name: 'OnPostprocessAudio', parameters: 'AudioClip clip', description: 'Called when an audio clip has completed importing.' },
    { name: 'OnPostprocessPrefab', parameters: 'GameObject root', description: 'Called when a prefab has completed importing.' },
    {
      name: 'OnPostprocessAllAssets',
      isStatic: true,
      parameters: 'string[] importedAssets, string[] deletedAssets, string[] movedAssets, string[] movedFromAssetPaths',
      description: 'Called after importing of any number of assets is complete.',
    },
  ],
};

export function messagesForBases(baseFullNames: Iterable<string>): UnityMessage[] {
  const byName = new Map<string, UnityMessage>();
  for (const base of baseFullNames) {
    for (const m of UNITY_MESSAGES[base] ?? []) {
      if (!byName.has(m.name)) byName.set(m.name, m);
    }
  }
  return [...byName.values()];
}

export function formatMessageSignature(m: UnityMessage, accessModifier: string): string {
  const parts: string[] = [];
  if (accessModifier && accessModifier !== 'none') parts.push(accessModifier);
  if (m.isStatic) parts.push('static');
  parts.push(m.returnType ?? 'void');
  return `${parts.join(' ')} ${m.name}(${m.parameters ?? ''})`;
}
